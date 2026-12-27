# Free public launch — GitHub Pages

The existing FastAPI/Rembg project remains available for local use. GitHub Pages cannot run Python or load a server model. The public static edition uses the lightweight U2NETP ONNX model and ONNX Runtime Web (single-threaded WASM in a worker), with all image cropping, segmentation and compression on the visitor's device. First AI use downloads the model and runtime from the same site; photographs are not uploaded. Expect different edge quality and speed from full U2NET, especially on slower phones. Keep-original mode works without the model. A failed AI job gives a fallback instruction.

This is appropriate for a free, non-commercial personal project. GitHub Pages has [usage limits and restrictions](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), including a soft monthly bandwidth limit. Hosting a commercial SaaS requires a different host. A free github.io address can be indexed; buying an independent domain is optional and incurs its own renewal cost.

## 1. GitHub repository

Create an empty **public** repository at https://github.com/new, for example `passport-photo-maker`. Do not include your private photos, API secrets, .env, venv, node_modules or downloaded patch files. Review `git status` before committing. From your project directory:

```bash
git init
git branch -M main
git add .gitignore .github README.md DEPLOY_FREE.md app.py security.py public_pages.py package.json package-lock.json requirements.txt requirements-dev.txt static scripts tests SECURITY.md PRESETS.md
git commit -m "Prepare free browser-based photo maker"
git remote add origin https://github.com/YOUR_USERNAME/passport-photo-maker.git
git push -u origin main
```

If you already have an origin, inspect it using `git remote -v` rather than adding another. Use GitHub's official login flow (never commit access tokens).

## 2. Publish

Open repository Settings → Pages → Build and deployment → Source: GitHub Actions. Open Actions, select "Build and deploy free photo maker", Run workflow (main). The job downloads exact-version browser runtime files and the published lightweight model, verifies the model checksum, builds the static public site, and runs a Chromium smoke test using the real model before deploying. A failed smoke test blocks publication. Review the job log rather than bypassing the check. The workflow permissions allow only reading code and deploying Pages. The model/license download sources are in the workflow; package and model notices are included in the published build.

When the workflow completes, use the live address displayed under Settings → Pages, normally:
`https://YOUR_USERNAME.github.io/passport-photo-maker/`

No Python server or payment method is required for this static deployment. The repo is public; user photos are never committed or uploaded by the application. No administrator dashboard is exposed. Ordinary host logs may record visitor IPs. Review GitHub's account security, enable MFA, and keep dependencies updated.

## 3. Google Search Console

Once the site loads over HTTPS, open https://search.google.com/search-console and add a URL-prefix property using your exact live Pages address (include the repository path). Choose HTML tag verification. Copy just the token from the content attribute, set the repository Actions variable `GOOGLE_SITE_VERIFICATION` to that value, and run the workflow again. Then verify in Search Console and submit the live `sitemap.xml` URL. For a project site, its repository-level robots.txt is not the host-root robots file; submit the sitemap explicitly.

The homepage includes crawlable text, unique titles and descriptions, a canonical URL based on Pages' actual configured URL, and genuine linked photo-dimension and JPEG-size guides. The deployment also includes a privacy page. Use URL Inspection to request indexing of the homepage and two guides. Indexing and rankings are not guaranteed; see [Google SEO Starter Guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide) and [sitemap/recrawl guide](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl).

## 4. Grow sustainably

- Start with the exact long-tail problems the editor solves: 35 × 45 mm photo, 200 × 230 px photo, signature to 10–20 KB, 20–50 KB JPG. Improve the useful guides and official notice links as requirements change.
- Do not create many near-identical pages, buy backlinks or claim government affiliation.
- Check real photo quality on low-end Android, iPhone and desktop; optimise device memory, inference time and accessible controls before promoting broadly.
- Track queries, impressions, clicks and indexing with Search Console; check Core Web Vitals.
- The model/runtime assets consume bandwidth on cache misses; GitHub Pages is not unlimited. If traffic outgrows its soft limit, migrate the static deployment to an appropriate host; use the browser-only edition or a dedicated backend if needed. Do not attempt to circumvent host limits.
- Test a real portrait before announcing the service. The CI smoke test verifies successful execution and absence of API upload, not acceptance by any government authority.
- Verify model and package license notices and review upstream updates before commercial use. The original U2NET authors note that training datasets have their own licenses.
