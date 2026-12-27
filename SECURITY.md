# Security and responsible deployment

## What is protected by this release

- No administrator dashboard, registration, database, password storage or management API is exposed. Interactive API docs and the OpenAPI route are disabled.
- The application admits at most one processing upload/inference request globally per process. There is no unbounded inference queue; concurrent requests receive HTTP 503 with Retry-After.
- An admitted request consumes one attempt in a rolling per-client-IP window (default five per ten minutes); exhausted clients receive HTTP 429. This includes admitted requests with invalid images or settings. Rejected busy/cooldown requests do not consume an attempt.
- After inference is attempted, the server rests for ten seconds by default. CPU inference defaults to two threads via OMP_NUM_THREADS unless overridden. Initial model download can take longer.
- Limits are enforced before multipart parsing. Declared and actual upload request sizes are bounded to 33 MiB, photos to 32 MiB, and the upload read has a 30-second total deadline. Still JPEG/PNG/WebP files are decoded by Pillow; source pixel dimensions and output dimensions are bounded.
- Browser-facing defenses include explicit Host allowlisting, same-origin POST checks and a custom header, no permissive CORS policy, a restrictive Content Security Policy, frame denial, MIME-sniffing protection and no-referrer. Cropper.js requires inline styles, so style-src permits them; script-src does not allow inline scripts or unsafe-eval.
- API responses and the HTML document use no-store. The app does not intentionally persist photos or results and uses no third-party image-processing API. Local crop, compression, signature and impression exports do not send pixels to FastAPI. Optional AI requests send a reduced portrait (up to 1600 px on the longest side) and return an alpha mask cached in the browser; the legacy API still accepts full-image processing requests. A multipart upload may temporarily spool to disk during parsing. Server operators can inspect any uploaded data, memory or temporary files, and can alter the JavaScript delivered to browsers.
- Unexpected model errors return a generic user-facing message. User-provided filenames are not used as server-side paths.

## Important limitations

These safeguards reduce common risks, but are not proof that the application is unhackable. No external penetration test, complete dependency vulnerability audit, or denial-of-service load test has been performed. An attacker with server administrator/root access can change code, read memory, inspect temporary files and defeat controls. If protecting photos from the hosting operator is essential, use this app locally on a trusted computer or use a trusted offline copy of the browser-only processing path.

This is an anonymous tool. IP addresses approximate users: people sharing a network may share an allowance, while a distributed attacker can use many source addresses. The limiter is bounded, in memory, and resets on restart. **Use one Uvicorn worker and one app instance**; multiple instances require a central shared limiter and job scheduler (for example Redis with atomic operations). There is no login or authenticated account quota. The custom request header is a browser cross-origin defense, not an API credential.

Stopping a browser request does not reliably cancel an existing native CPU inference job. It continues without queuing another job. The application has an upload read deadline, not a hard inference execution deadline. Use process-level supervision, timeouts, memory and CPU limits to restart unhealthy inference workers in a production deployment.

## Safest local usage

Run only on localhost and disable proxy-header interpretation when not behind a known proxy:

```bash
python -m uvicorn app:app --host 127.0.0.1 --port 8001 --workers 1 --no-proxy-headers --no-server-header --limit-concurrency 20
```

## Before Internet deployment

Do not expose Uvicorn directly. If you decide to host publicly:

1. Run a managed reverse proxy or load balancer serving HTTPS, enforce TLS redirects, and firewall the app's port so only that proxy can connect.
2. Set `PASSPORT_ALLOWED_HOSTS` to the public hostname. Bind Uvicorn to localhost, use **one worker**, and configure forwarding trust to the actual proxy address only. Never trust forwarded headers from arbitrary clients; the proxy must overwrite client-address and scheme headers rather than accepting user-provided values.
3. Set the proxy's body-size limit to 33 MiB, request/upload timeouts, per-IP request/connection limits, and a global connection limit. Configure platform-level DDoS protection. The app's admission gate is not a replacement for edge protection.
4. Run the application as a dedicated non-root service user. Restrict file permissions, configure memory/CPU/process limits and service supervision. Pre-download and verify your model in a controlled environment rather than granting unnecessary runtime network access. Use a private temporary directory.
5. Protect the hosting control panel, SSH, repository and cloud account using strong unique credentials, MFA, minimal permissions, and security updates. Never put credentials or secret environment files in Git. Avoid exposing internal health or management interfaces if they are not needed.
6. Enable appropriate security monitoring without logging request bodies, photos, or generated image responses. Apply reasonable log retention and disclose relevant IP processing and temporary storage to users.
7. Update and audit Python/npm dependencies, including the image decoder, multipart parser, ONNX Runtime and model packages. Run automated security tests; seek a professional review before handling sensitive government ID photographs at scale.
8. Add authenticated user accounts and a shared store for stricter per-user quota enforcement if the application becomes a public service.

Useful references:
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- [Uvicorn proxy and forwarding documentation](https://uvicorn.dev/deployment/#proxies-and-forwarded-headers)

## Reporting vulnerabilities

If you publish this repository, configure a private security-reporting channel under the repository's Security settings. Ask reporters to include a minimal reproduction without real ID photographs, credentials, or personal details. Do not request secret information in public issues.
