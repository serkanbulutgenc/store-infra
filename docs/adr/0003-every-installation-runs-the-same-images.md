# Every installation runs the same images; what differs between stores is read at runtime

Store name, branding and settings live in the store's database, and server facts (domain, SMTP, secrets) in env files written by the setup script. Nothing about a store is built into an image. Rejected: building images per store, which makes every release a build per store and lets installations drift.
