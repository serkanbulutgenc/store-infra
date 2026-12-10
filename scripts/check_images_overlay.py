"""The published-images overlay (compose.images.yaml), checked on resolved Compose configurations.

    check_images_overlay.py BUILT.json PULLED.json API_IMAGE WEB_IMAGE

The first two are files (or pipes) with `docker compose config --format json` output, without
and with the overlay. Only the app services' images and build instructions may differ.
"""

import json
import sys


def problems(built: dict, pulled: dict, api: str, web: str) -> list[str]:
    images = {"api": api, "worker": api, "beat": api, "web": web}
    out = []
    for name, image in images.items():
        service = pulled["services"][name]
        if service.get("image") != image:
            out.append(f"{name} must run {image}, not {service.get('image')}")
        if "build" in service:
            out.append(f"{name} must not be buildable: a missing image would be built instead")
    if built["services"].keys() != pulled["services"].keys():
        out.append("the overlay must not add or remove services")
    for name, service in pulled["services"].items():
        skip = {"image", "build"} if name in images else set()
        before = built["services"].get(name, {})
        changed = sorted(k for k in before.keys() | service.keys() if before.get(k) != service.get(k))
        out.extend(f"{name}.{key} must be as in the built stack" for key in changed if key not in skip)
    return out


if __name__ == "__main__":
    configs = []
    for path in sys.argv[1:3]:
        with open(path) as file:
            configs.append(json.load(file))
    bad = problems(*configs, *sys.argv[3:5])
    if bad:
        print("FAIL: " + "\nFAIL: ".join(bad))
        sys.exit(1)
