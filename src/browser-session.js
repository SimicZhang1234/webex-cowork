const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

function truncateText(value, maxLength = 4000) {
  const text = String(value || '').trim();
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 3)}...`;
}

class BrowserSessionManager {
  constructor() {
    this.context = null;
    this.contextPromise = null;
    this.pages = new Map();
    this.browserFlavor = 'chromium';
  }

  async ensureContext({ dataDir, headless }) {
    if (this.context) {
      return this.context;
    }

    if (this.contextPromise) {
      return this.contextPromise;
    }

    const profileDir = path.join(dataDir || os.tmpdir(), 'browser-profile');
    fs.mkdirSync(profileDir, { recursive: true });

    this.contextPromise = this.createContext(profileDir, headless)
      .then((context) => {
        this.context = context;
        this.context.on('close', () => {
          this.context = null;
          this.contextPromise = null;
          this.pages.clear();
        });
        return context;
      })
      .catch((error) => {
        this.contextPromise = null;
        throw error;
      });

    return this.contextPromise;
  }

  async createContext(profileDir, headless) {
    const launchOptions = {
      headless,
      viewport: {
        width: 1440,
        height: 960
      },
      ignoreHTTPSErrors: true,
      args: ['--disable-dev-shm-usage']
    };

    try {
      const context = await chromium.launchPersistentContext(profileDir, {
        ...launchOptions,
        channel: 'chrome'
      });
      this.browserFlavor = 'chrome';
      return context;
    } catch (_error) {
      const context = await chromium.launchPersistentContext(profileDir, launchOptions);
      this.browserFlavor = 'chromium';
      return context;
    }
  }

  async getPage(threadId, options = {}) {
    const context = await this.ensureContext(options);
    const existingPage = this.pages.get(threadId);
    if (existingPage && !existingPage.isClosed()) {
      return existingPage;
    }

    const page = await context.newPage();
    this.pages.set(threadId, page);
    return page;
  }

  async open(threadId, { url, dataDir, headless }) {
    const page = await this.getPage(threadId, { dataDir, headless });
    await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 120000
    });

    return {
      browser: this.browserFlavor,
      title: await page.title(),
      url: page.url()
    };
  }

  async snapshot(threadId, { dataDir, headless, maxElements = 30, maxText = 4000 } = {}) {
    const page = await this.getPage(threadId, { dataDir, headless });
    await page.waitForLoadState('domcontentloaded');

    return page.evaluate(
      ({ maxElements: maxInteractiveElements, maxTextLength }) => {
        function selectorFor(element) {
          if (element.id) {
            return `#${element.id}`;
          }
          if (element.getAttribute('data-testid')) {
            return `[data-testid="${element.getAttribute('data-testid')}"]`;
          }
          if (element.getAttribute('name')) {
            return `${element.tagName.toLowerCase()}[name="${element.getAttribute('name')}"]`;
          }
          if (element.getAttribute('aria-label')) {
            return `${element.tagName.toLowerCase()}[aria-label="${element.getAttribute('aria-label')}"]`;
          }
          return element.tagName.toLowerCase();
        }

        const interactiveElements = Array.from(
          document.querySelectorAll('a, button, input, textarea, select, [role="button"], [contenteditable="true"]')
        )
          .filter((element) => {
            const styles = window.getComputedStyle(element);
            return styles.display !== 'none' && styles.visibility !== 'hidden';
          })
          .slice(0, maxInteractiveElements)
          .map((element) => ({
            selector: selectorFor(element),
            tag: element.tagName.toLowerCase(),
            text: (element.innerText || element.value || '').trim().slice(0, 140),
            type: element.getAttribute('type') || '',
            placeholder: element.getAttribute('placeholder') || ''
          }));

        return {
          title: document.title,
          url: window.location.href,
          bodyText: (document.body?.innerText || '').trim().slice(0, maxTextLength),
          interactiveElements
        };
      },
      {
        maxElements,
        maxTextLength: maxText
      }
    );
  }

  async click(threadId, { selector, dataDir, headless }) {
    const page = await this.getPage(threadId, { dataDir, headless });
    await page.locator(selector).first().click({
      timeout: 30000
    });
    return {
      ok: true,
      selector,
      url: page.url()
    };
  }

  async type(threadId, { selector, text, clearFirst = true, pressEnter = false, dataDir, headless }) {
    const page = await this.getPage(threadId, { dataDir, headless });
    const locator = page.locator(selector).first();

    if (clearFirst) {
      await locator.fill('');
    }

    await locator.fill(String(text || ''));

    if (pressEnter) {
      await locator.press('Enter');
    }

    return {
      ok: true,
      selector,
      textLength: String(text || '').length
    };
  }

  async press(threadId, { key, dataDir, headless }) {
    const page = await this.getPage(threadId, { dataDir, headless });
    await page.keyboard.press(key);
    return {
      ok: true,
      key
    };
  }

  async waitFor(threadId, { selector, text, timeoutMs = 30000, dataDir, headless }) {
    const page = await this.getPage(threadId, { dataDir, headless });

    if (selector) {
      await page.locator(selector).first().waitFor({
        state: 'visible',
        timeout: timeoutMs
      });
    }

    if (text) {
      await page.waitForFunction(
        (expected) => document.body?.innerText?.includes(expected),
        text,
        {
          timeout: timeoutMs
        }
      );
    }

    return {
      ok: true,
      selector: selector || '',
      text: text || ''
    };
  }

  async evaluate(threadId, { expression, dataDir, headless }) {
    const page = await this.getPage(threadId, { dataDir, headless });
    const value = await page.evaluate((code) => {
      const result = window.eval(code);
      return JSON.parse(JSON.stringify(result));
    }, expression);

    return {
      ok: true,
      value
    };
  }

  async close(threadId) {
    const page = this.pages.get(threadId);
    if (page && !page.isClosed()) {
      await page.close();
    }
    this.pages.delete(threadId);
    return {
      ok: true
    };
  }

  async closeAll() {
    for (const [threadId] of this.pages) {
      await this.close(threadId);
    }

    if (this.context) {
      await this.context.close();
    }

    this.context = null;
    this.contextPromise = null;
    this.pages.clear();
  }
}

module.exports = {
  browserSessions: new BrowserSessionManager(),
  truncateText
};
