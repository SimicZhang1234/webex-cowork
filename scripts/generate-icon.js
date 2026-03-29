const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

async function main() {
  const projectRoot = path.resolve(__dirname, '..');
  const sourcePath = path.join(projectRoot, 'renderer', 'bridge-w.svg');
  const outputDir = path.join(projectRoot, 'build');
  const outputPath = path.join(outputDir, 'icon.png');
  const svgMarkup = fs.readFileSync(sourcePath, 'utf8');

  fs.mkdirSync(outputDir, { recursive: true });

  let browser;
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true
    });
  } catch (_error) {
    browser = await chromium.launch({
      headless: true
    });
  }
  const page = await browser.newPage({
    viewport: {
      width: 512,
      height: 512
    }
  });

  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:transparent;display:grid;place-items:center;width:100vw;height:100vh;">${svgMarkup}<style>svg{width:512px;height:512px;display:block;}</style></body></html>`
  );

  await page.locator('svg').screenshot({
    path: outputPath,
    omitBackground: true
  });

  await browser.close();
  console.log(`Wrote ${outputPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
