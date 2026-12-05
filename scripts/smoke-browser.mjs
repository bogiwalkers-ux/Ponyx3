import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const port = Number(process.env.SMOKE_PORT ?? 4173);
const chrome =
  process.env.CHROME_BIN ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const url = `http://127.0.0.1:${port}/?smoke=${Date.now()}`;

const preview = spawn(
  process.execPath,
  [join(process.cwd(), "node_modules", "vite", "bin", "vite.js"), "preview", "--host", "127.0.0.1", "--port", String(port)],
  { stdio: ["ignore", "pipe", "pipe"] },
);
let previewOutput = "";
preview.stdout.on("data", (chunk) => {
  previewOutput += String(chunk);
});
preview.stderr.on("data", (chunk) => {
  previewOutput += String(chunk);
});

try {
  await waitForPreview(preview, url);
  const dom = await dumpDom(url, chrome);
  if (!dom.includes("PONYX3")) {
    throw new Error("Browser smoke could not find the PONYX3 app brand");
  }
  console.log("Browser smoke passed.");
} finally {
  preview.kill("SIGTERM");
}

function waitForPreview(child, targetUrl) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearInterval(interval);
      fn(value);
    };
    const timeout = setTimeout(
      () => finish(reject, new Error(`Timed out waiting for Vite preview:\n${previewOutput}`)),
      10_000,
    );
    const interval = setInterval(() => {
      fetch(targetUrl, { cache: "no-store" }).then(
        (response) => {
          if (response.ok) finish(resolve);
        },
        () => undefined,
      );
    }, 250);
    child.on("exit", (code) => {
      finish(reject, new Error(`Vite preview exited early with code ${code}:\n${previewOutput}`));
    });
  });
}

function dumpDom(targetUrl, chromePath) {
  return new Promise((resolve, reject) => {
    let error = "";
    let settled = false;
    let inspectionStarted = false;
    const profile = mkdtempSync(join(tmpdir(), "open-vibe-coding-chrome-smoke-"));
    const child = spawn(chromePath, [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-cache",
      `--user-data-dir=${profile}`,
      "--remote-debugging-port=0",
      targetUrl,
    ]);
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      done(reject, new Error(`Chrome timed out. stderr:\n${error}`));
    }, 20_000);
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      child.kill("SIGTERM");
      fn(value);
    };
    child.stderr.on("data", (chunk) => {
      error += String(chunk);
      if (inspectionStarted) return;
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(error);
      if (!match) return;
      inspectionStarted = true;
      setTimeout(() => {
        inspectPageDom(match[1], targetUrl).then(
          (dom) => done(resolve, dom),
          (failure) => done(reject, failure),
        );
      }, 8_000);
    });
    child.on("error", (err) => done(reject, err));
    child.on("exit", (code) => {
      if (!settled) done(reject, new Error(`Chrome exited ${code}: ${error}`));
    });
  });
}

async function inspectPageDom(browserWebSocketUrl, targetUrl) {
  const endpoint = new URL(browserWebSocketUrl);
  const targets = await fetch(`http://${endpoint.host}/json/list`).then((response) => response.json());
  const page = targets.find((target) => target.type === "page" && target.url.startsWith(targetUrl));
  if (!page?.webSocketDebuggerUrl) {
    throw new Error(`Chrome page target not found for ${targetUrl}`);
  }
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error("Timed out reading browser DOM"));
    }, 5_000);
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: {
          expression: `(async () => {
            const chat = document.querySelector(".ob-chat");
            const header = document.querySelector(".ob-chat-header");
            const title = document.querySelector(".ob-chat-header strong");
            const composer = document.querySelector(".ob-composer textarea");
            const importZip = document.querySelector(".ponyx3-import-zip");
            const brand = document.querySelector(".ponyx3-brand strong");
            if (!chat || !header || !title || !composer || !importZip || !brand) {
              throw new Error("Build UI is missing its chat input, ZIP import control, or brand");
            }
            if (title.textContent?.trim() !== "Build" || brand.textContent?.trim() !== "PONYX3") {
              throw new Error("Build panel or PONYX3 brand did not render correctly");
            }

            const settingsButton = document.querySelector('.ponyx3-top-actions button[aria-label="Settings"]');
            if (!(settingsButton instanceof HTMLButtonElement)) {
              throw new Error("Settings button is missing");
            }
            settingsButton.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const settings = document.querySelector(".ob-settings");
            const apiKeyInput = settings?.querySelector('input[type="password"]');
            const apiKeyStatus = settings?.querySelector('[role="status"]');
            if (!settings || !apiKeyInput || !apiKeyStatus || !apiKeyStatus.textContent?.includes("API key belum diisi")) {
              throw new Error("Settings status missing: dialog=" + Boolean(settings) + ", keyInput=" + Boolean(apiKeyInput) + ", status=" + (apiKeyStatus?.textContent ?? "none"));
            }
            settings.querySelector("header .ob-icon-button")?.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (document.querySelector(".ob-settings")) {
              throw new Error("Settings close button did not close the dialog");
            }

            const navButtons = Array.from(document.querySelectorAll(".ponyx3-bottom-nav button"));
            const toolsNav = navButtons.find((button) => button.textContent?.trim() === "Tools");
            if (!(toolsNav instanceof HTMLButtonElement)) {
              throw new Error("Tools navigation button is missing");
            }
            toolsNav.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const toolCards = Array.from(document.querySelectorAll(".ponyx3-tool-card"));
            if (toolCards.length !== 7) {
              throw new Error("Expected 7 functional Tools cards, found " + toolCards.length);
            }
            const importCard = toolCards.find((button) => button.textContent?.includes("Import ZIP"));
            const importInput = document.querySelector(".ponyx3-tools-file-input");
            if (!(importCard instanceof HTMLButtonElement) || !(importInput instanceof HTMLInputElement)) {
              throw new Error("Tools ZIP import control is missing");
            }
            let importWasTriggered = false;
            importInput.click = () => { importWasTriggered = true; };
            importCard.click();
            if (!importWasTriggered) {
              throw new Error("Tools Import ZIP card is not connected to the file input");
            }

            // Import a real, harmless ZIP fixture to exercise the project pipeline without an AI provider.
            const zipBase64 = "UEsDBBQAAAAIAFFxhV203nwB1AAAAEEBAAAKAAAAaW5kZXguaHRtbHWQP0/DMBDFv4oxSzMQC7EgcfHSCSG1qGWAMXUO1Wr8p86zRL49bhxGlhvuvfvdvaO7IRjMkcUZbtS0Vu4HTY7RC3Pu08ToZMb3w7PUBIuR9ft+9/X5JI4uXFh88ARSVSBVh09hmAuit77gHv/8ry6GhHWgtOmUgeCFHTqJ0pR6O1pzEY5JVUlTXNSQi3go6JlU1DSZZCN0OT479mivmdN85JENQtrI+wXWtMGbG6/bNN3/3hu6acE/2AaP4ujkIXtYx2L/Jl9IrctI1TiqZlPLr34BUEsDBBQAAAAIAFFxhV1BcF+ETQAAAE8AAAALAAAAc3JjL0FwcC50c3hLrSjILypRSElNSyzNKVFIK81LLsnMz1NwLCjQ0KxWKEotKS3KU7DJTczMs7PJMLQL8PeLjDBWCM7Nz05VCEktLrHRB4ra6IMVKNQCAFBLAQIUAxQAAAAIAFFxhV203nwB1AAAAEEBAAAKAAAAAAAAAAAAAACAAQAAAABpbmRleC5odG1sUEsBAhQDFAAAAAgAUXGFXUFwX4RNAAAATwAAAAsAAAAAAAAAAAAAAIAB/AAAAHNyYy9BcHAudHN4UEsFBgAAAAACAAIAcQAAAHIBAAAAAA==";
            const zipBytes = Uint8Array.from(atob(zipBase64), (character) => character.charCodeAt(0));
            const zipFile = new File([zipBytes], "pony-smoke.zip", { type: "application/zip" });
            const transfer = new DataTransfer();
            transfer.items.add(zipFile);
            Object.defineProperty(importInput, "files", { configurable: true, value: transfer.files });
            importInput.dispatchEvent(new Event("change", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 900));

            const toolsNavAfterImport = Array.from(document.querySelectorAll(".ponyx3-bottom-nav button"))
              .find((button) => button.textContent?.trim() === "Tools");
            toolsNavAfterImport?.click();
            await new Promise((resolve) => setTimeout(resolve, 150));
            const updatedToolCards = Array.from(document.querySelectorAll(".ponyx3-tool-card"));
            const filesCard = updatedToolCards.find((button) => button.textContent?.includes("Files & Code Editor"));
            if (!(filesCard instanceof HTMLButtonElement) || filesCard.disabled) {
              throw new Error("Imported project did not enable Files & Code Editor without an AI provider");
            }
            filesCard.click();
            await new Promise((resolve) => setTimeout(resolve, 1200));
            if (!document.querySelector(".cm-editor") || !document.querySelector(".ob-file-tree")) {
              throw new Error("Imported project did not open the code editor");
            }
            const previewNav = Array.from(document.querySelectorAll(".ponyx3-bottom-nav button"))
              .find((button) => button.textContent?.trim() === "Preview");
            previewNav?.click();
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const localPreview = document.querySelector(".ob-local-preview iframe");
            if (!(localPreview instanceof HTMLIFrameElement) || !localPreview.getAttribute("srcdoc")?.includes("PONYX3 Smoke Test")) {
              throw new Error("Imported static HTML preview did not load without an AI provider");
            }
            const logsCard = Array.from(document.querySelectorAll(".ponyx3-tool-card")).find((button) => button.textContent?.includes("Logs & Diagnostics"));
            logsCard?.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (!document.querySelector(".ponyx3-logs-panel.is-visible")) {
              throw new Error("Tools Logs & Diagnostics card did not open Logs");
            }
            const buildNav = Array.from(document.querySelectorAll(".ponyx3-bottom-nav button"))
              .find((button) => button.textContent?.trim() === "Build");
            buildNav?.click();
            await new Promise((resolve) => setTimeout(resolve, 100));

            title.textContent = "html <!DOCTYPE html> <html lang=zh-CN> <head>".repeat(40);
            const chatRect = chat.getBoundingClientRect();
            const headerRect = header.getBoundingClientRect();
            const titleRect = title.getBoundingClientRect();
            if (headerRect.width > chatRect.width + 1 || titleRect.right > chatRect.right + 1) {
              throw new Error("Long conversation title overflowed the chat column");
            }
            return document.documentElement.outerHTML;
          })()`,
          returnByValue: true,
          awaitPromise: true,
        },
      }));
    });
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== 1) return;
      clearTimeout(timeout);
      socket.close();
      const value = message.result?.result?.value;
      if (typeof value === "string") resolve(value);
      else reject(new Error(`Failed reading browser DOM: ${JSON.stringify(message)}`));
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("Chrome DevTools WebSocket failed"));
    });
  });
}
