Test fixtures for index.html

1. 01-empty.json — zero-byte file; expect an "empty file" error.
2. 02-invalid-json.json — malformed JSON; expect an "Invalid JSON" error.
3. 03-missing-fields.json — an Accounts record is missing "profit"; expect a missing required field error.
4. 04-unknown-unit.json — unit "thousands" is unsupported; expect an unknown unit error.
5. 05-hundreds-of-filings.json — 250 valid filing records; expect successful load plus a large-dataset performance warning.

How to test:
- Open index.html in a modern browser.
- Use "Choose JSON file" and select each fixture.
- Failed validations leave the previously loaded dashboard unchanged.
- The 250-record file should load and show a warning, not be rejected.
