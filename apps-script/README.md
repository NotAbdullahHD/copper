# Copper on Google Apps Script

Google Apps Script can serve the Copper start page from a `script.google.com`
web-app URL. It is the newest mirror provider and works through the same Lite
worker as the other static links.

## deploy

1. Run `npm run build:apps-script` to generate `apps-script/index.html`.
2. Open <https://script.google.com/home> and create a new project.
3. Replace the contents of `Code.gs` with `apps-script/Code.gs`.
4. Add an HTML file named `index` and paste `apps-script/index.html` into it.
5. Choose **Deploy → New deployment → Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone**
6. Copy the `/exec` URL and add it to `LINKS.md`.

The generated page loads CSS, JS and images from the jsDelivr CDN, so the Apps
Script project stays small. `apps-script/index.html` is generated and ignored
by git.
