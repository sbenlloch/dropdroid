# `apks/` — local test APKs (not tracked)

This folder holds APKs used to exercise the install-and-run path locally. **Its contents
are git-ignored** — only this README is tracked.

Use freely redistributable, open-source apps for testing — for example builds from
[F-Droid](https://f-droid.org) (a file manager, a gallery, a terminal, a simple game).
The test harness picks them up from here:

```bash
python3 scripts/apk-test.py apks/*.apk   # PASS / BLANK / CRASH per app
```

**Do not commit APKs**, and never place proprietary, paid, or private apps here — nothing
in this folder should ever end up in the repository or in a published build. Keep the
examples throughout the docs and tests on neutral, shareable apps.
