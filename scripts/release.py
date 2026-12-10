"""Plan a Release: its number, its release file and the notes of its GitHub release.

    release.py OUT_DIR < app_tags

Run in the store-infra checkout, with every tag fetched. Standard input holds the two app
repos' version tags, one a line. The inputs are environment variables (see the Release
workflow). Writes OUT_DIR/version, OUT_DIR/release.env and OUT_DIR/notes.md; tags nothing.
"""

import os
import re
import subprocess
import sys
from pathlib import Path

VERSION = re.compile(r"v(\d+)\.(\d+)\.(\d+)")
APPS = {"API": ("store-backend", "API"), "WEB": ("store-frontend", "web")}
SHA_TAG = re.compile(r"sha-[0-9a-f]{7,40}")

Version = tuple[int, int, int]


def versions(lines: list[str]) -> list[Version]:
    matches = (VERSION.fullmatch(line.strip()) for line in lines)
    return sorted(tuple(map(int, m.groups())) for m in matches if m)


def name(version: Version) -> str:
    return "v%d.%d.%d" % version


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def release_file(tag: str) -> dict[str, str]:
    lines = git("show", f"{tag}:release.env").splitlines()
    return dict(line.split("=", 1) for line in lines if "=" in line)


def bumped(last: Version, bump: str) -> Version:
    major, minor, patch = last
    return {"major": (major + 1, 0, 0), "minor": (major, minor + 1, 0), "patch": (major, minor, patch + 1)}[bump]


class Refused(Exception):
    pass


def plan(env: dict, app_tags: list[str]) -> dict[str, str]:
    for key, (_, label) in APPS.items():
        if env.get(key) and not SHA_TAG.fullmatch(env[key]):
            raise Refused(f"the {label} image must be sha-<commit>, not {env[key]!r}")
    bump = env.get("BUMP") or "patch"
    if bump not in ("patch", "minor", "major"):
        raise Refused(f"the bump must be patch, minor or major, not {bump!r}")
    released = versions(git("tag", "--list").splitlines())
    if released:
        previous = release_file(name(released[-1]))
        version = bumped(released[-1], bump)
    else:
        previous = {}
        if not all(env.get(key) for key in APPS):
            raise Refused("the first release needs both images")
        apps = versions(app_tags)
        if not apps:
            raise Refused("no vX.Y.Z tag in the app repos to number the first release from")
        major, minor, _ = apps[-1]
        version = (major, minor + 1, 0)
    images = {
        key: f"ghcr.io/{env['OWNER']}/{repo}:{env[key]}" if env.get(key) else previous[f"{key}_IMAGE"]
        for key, (repo, _) in APPS.items()
    }
    asked = [item for item in re.split(r"[\s,]+", env.get("WITHDRAWS", "")) if item]
    for item in asked:
        if not VERSION.fullmatch(item) or versions([item])[0] not in released:
            raise Refused(f"there is no release {item} to withdraw")
    withdrawn = [name(v) for v in versions(asked)]
    if released and name(released[-1]) in withdrawn and not all(env.get(key) for key in APPS):
        raise Refused(f"give both images: {name(released[-1])} is withdrawn, so nothing is kept from it")
    rollback = env.get("CANNOT_ROLL_BACK") != "true"
    release_env = (
        f"API_IMAGE={images['API']}\n"
        f"WEB_IMAGE={images['WEB']}\n"
        f"WITHDRAWS={' '.join(withdrawn)}\n"
        f"ROLLBACK={'yes' if rollback else 'no'}\n"
    )
    return {
        "version": name(version) + "\n",
        "release.env": release_env,
        "notes.md": notes(env, images, withdrawn, rollback=rollback),
    }


def bullets(text: str) -> str:
    items = [item.strip() for item in text.split("|") if item.strip()]
    return "\n".join(f"- {item}" for item in items) or "None."


def notes(env: dict, images: dict, withdrawn: list[str], *, rollback: bool) -> str:
    parts = []
    if not rollback:
        parts.append("**This release cannot be rolled back.** Take a backup first.")
    if withdrawn:
        parts.append(f"Withdraws {', '.join(withdrawn)}.")
    parts.append(f"- API: `{images['API']}`\n- Web: `{images['WEB']}`")
    parts.append(f"## Manual steps\n\n{bullets(env.get('MANUAL_STEPS', ''))}")
    parts.append(f"## New env values\n\n{bullets(env.get('NEW_ENV_VALUES', ''))}")
    return "\n\n".join(parts) + "\n"


if __name__ == "__main__":
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    try:
        files = plan(dict(os.environ), sys.stdin.read().splitlines())
    except Refused as refusal:
        sys.exit(f"release: {refusal}")
    for filename, text in files.items():
        (out / filename).write_text(text)
