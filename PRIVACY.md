# Privacy Policy

**Prompt Privacy Shield** is a local-only browser extension. It does not collect, transmit, sell, or share any personal data, prompt contents, browsing history, telemetry, or analytics.

## Data Processing
- All secret and personal-data detection, tokenization, redaction, and unmasking run **100% locally** inside your browser.
- The extension makes **zero external network requests** and includes no telemetry, analytics, or remote APIs.

## Local Storage
- Masked values and their placeholder mappings are stored locally in your browser (either persistently across restarts or for the current browser session only, according to your chosen setting).
- Extension settings, custom dictionary terms, and exclusion rules are stored locally in your browser.
- You can clear stored vault mappings or reset extension data at any time from the extension Popup or by removing the extension.

## Permissions
- **Storage (`storage`):** Saves your preferences and local vault mappings inside the browser.
- **Scripting (`scripting`):** Enables prompt protection on any additional websites you explicitly add in Settings.
- **Host permissions:** Used strictly to detect and mask sensitive data inside prompt editors on supported AI chat websites (and any additional origins you explicitly approve).

## Contact
For general privacy questions, open an issue in the project repository. To report a security vulnerability privately, see [SECURITY.md](SECURITY.md).
