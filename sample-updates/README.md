# Sample update source

`npm run demo` points Bevel Core here with `--update-source ../sample-updates`, so "Check for updates" in the app finds **Demo Supply Co. 1.1.0** (it adds `holiday-returns.md`) and can install it.

An update source is either:

- **A folder** like this one, holding complete pack folders. Bevel installs the highest version whose `id` matches the installed pack.
- **An https URL** to a manifest: `{ "packs": [{ "id": "demo-supply", "version": "1.1.0", "notes": "…", "url": "demo-supply-1.1.0.zip" }] }`, where each `url` (absolute, or relative to the manifest) is a zip of a pack folder.
