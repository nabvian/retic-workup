# Security

Please report vulnerabilities to me privately at engikd1993@gmail.com, not in a public issue, with steps to reproduce.

In scope: the calculator page (`dist/`), the Worker (`server/`), the release and anchoring scripts.
I especially want to hear about anything that sends data, or any part of a loaded report, from the page without the user pressing Send, bypasses the
identifier checks or consent on the feedback API, reads feedback without Cloudflare Access, or alters signed
registry or audit data undetected.
