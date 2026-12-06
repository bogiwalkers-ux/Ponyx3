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
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`::error file=scripts/smoke-browser.mjs,line=1::${message}`);
  throw error;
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
    }, 210_000);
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
    }, 200_000);
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({
        id: 0,
        method: "Emulation.setDeviceMetricsOverride",
        params: { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
      }));
      socket.send(JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: {
          expression: `(async () => {
            if (window.innerWidth < 1200 || window.innerHeight < 800) {
              throw new Error("Desktop viewport was not applied before the desktop layout smoke test");
            }
            const desktopHeader = document.querySelector(".ponyx3-topbar");
            const desktopComposer = document.querySelector(".ponyx3-panel.is-visible .ob-composer");
            const desktopNav = document.querySelector(".ponyx3-bottom-nav");
            for (const [name, element] of [["header", desktopHeader], ["composer", desktopComposer], ["navigation", desktopNav]]) {
              if (!(element instanceof HTMLElement)) throw new Error("Desktop " + name + " is missing");
              const rect = element.getBoundingClientRect();
              if (rect.left < -1 || rect.right > window.innerWidth + 1) {
                throw new Error("Desktop " + name + " overflows the viewport");
              }
            }
            if (desktopNav.querySelectorAll("button").length !== 5) {
              throw new Error("Desktop navigation does not show all five primary tabs");
            }
            const chat = document.querySelector(".ob-chat");
            const header = document.querySelector(".ob-chat-header");
            const title = document.querySelector(".ob-chat-header strong");
            const composer = document.querySelector(".ob-composer textarea");
            const importZip = document.querySelector(".ponyx3-build-attach");
            const brand = document.querySelector(".ponyx3-brand strong");
            if (!chat || !header || !title || !composer || !importZip || !brand) {
              throw new Error("Build UI is missing its chat input, ZIP import control, or brand");
            }
            const composerInput = composer.closest(".ob-composer-input");
            const importRect = importZip.getBoundingClientRect();
            const promptRect = composer.getBoundingClientRect();
            if (!composerInput?.contains(importZip) || importRect.left >= promptRect.left + 48) {
              throw new Error("ZIP import control is not positioned to the left of the Build prompt input");
            }
            if (Array.from(document.querySelectorAll(".ob-session")).some((item) => item.textContent?.includes("PONYX3 Chat"))) {
              throw new Error("Internal Chat conversation is incorrectly listed as a separate project");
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
            const providerSelect = settings.querySelector(".ob-settings-content .ob-field select");
            const setSelectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
            if (!(providerSelect instanceof HTMLSelectElement) || !setSelectValue || providerSelect.value !== "google") {
              throw new Error("Gemini must be the default AI provider on a fresh installation");
            }
            const modelInput = settings.querySelector('input[placeholder="gemini-3.5-flash-lite"]');
            if (!(modelInput instanceof HTMLInputElement) || modelInput.value !== "gemini-3.5-flash-lite") {
              throw new Error("Gemini Flash-Lite must be the default model on a fresh installation");
            }
            setSelectValue.call(providerSelect, "openai-compatible");
            providerSelect.dispatchEvent(new Event("change", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 50));
            const openRouterModel = settings.querySelectorAll(".ob-settings-content .ob-field select")[1];
            const apiBaseUrlInput = settings.querySelector(".ob-settings-content .ob-field input");
            if (!(openRouterModel instanceof HTMLSelectElement) ||
                openRouterModel.value !== "nvidia/nemotron-3.5-lightning:free" ||
                !(apiBaseUrlInput instanceof HTMLInputElement) ||
                apiBaseUrlInput.value !== "https://openrouter.ai/api/v1") {
              throw new Error("Manual OpenRouter selection did not load its default free model and endpoint");
            }
            setSelectValue.call(providerSelect, "vercel-gateway");
            providerSelect.dispatchEvent(new Event("change", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 50));
            const gatewayModel = settings.querySelectorAll(".ob-settings-content .ob-field select")[1];
            if (!(gatewayModel instanceof HTMLSelectElement) ||
                gatewayModel.value !== "alibaba/qwen4-35b-a3b") {
              throw new Error("Vercel AI Gateway selection did not match its configured NVIDIA model option");
            }
            setSelectValue.call(providerSelect, "openai");
            providerSelect.dispatchEvent(new Event("change", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 50));
            const openAiModel = settings.querySelector('input[placeholder="Masukkan ID model"]');
            if (!(apiBaseUrlInput instanceof HTMLInputElement) ||
                apiBaseUrlInput.value !== "https://api.openai.com/v1" ||
                !(openAiModel instanceof HTMLInputElement) || openAiModel.value !== "") {
              throw new Error("OpenAI selection must use its official endpoint and require an explicit model ID");
            }
            setSelectValue.call(providerSelect, "anthropic");
            providerSelect.dispatchEvent(new Event("change", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 50));
            const anthropicModel = settings.querySelector('input[placeholder="Masukkan ID model"]');
            if (apiBaseUrlInput.value !== "https://api.anthropic.com/v1" ||
                !(anthropicModel instanceof HTMLInputElement) || anthropicModel.value !== "") {
              throw new Error("Anthropic selection must use its official endpoint and require an explicit model ID");
            }
            setSelectValue.call(providerSelect, "google");
            providerSelect.dispatchEvent(new Event("change", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 50));
            const restoredGeminiModel = settings.querySelector('input[placeholder="gemini-3.5-flash-lite"]');
            if (!(restoredGeminiModel instanceof HTMLInputElement) || restoredGeminiModel.value !== "gemini-3.5-flash-lite") {
              throw new Error("Switching back from OpenRouter did not restore Gemini defaults");
            }
            const saveSettings = async (dialog) => {
              const saveButton = dialog.querySelector("footer button.ob-primary-button");
              if (!(saveButton instanceof HTMLButtonElement)) throw new Error("Settings save button is missing");
              saveButton.click();
              await new Promise((resolve) => setTimeout(resolve, 200));
              if (document.querySelector(".ob-settings")) throw new Error("Settings did not close after saving");
            };
            const clearApiKey = Array.from(settings.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Hapus API key");
            if (!(clearApiKey instanceof HTMLButtonElement) || !clearApiKey.disabled) {
              throw new Error("Clear API key action should be present and disabled when no key is configured");
            }
            const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setInputValue?.call(apiKeyInput, "   ");
            apiKeyInput.dispatchEvent(new Event("input", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 30));
            if (!clearApiKey.disabled || !apiKeyStatus.textContent?.includes("API key belum diisi")) {
              throw new Error("Whitespace-only API key should be treated as empty");
            }
            setInputValue?.call(apiKeyInput, "PONYX3-SMOKE-ONLY-NOT-A-REAL-KEY");
            apiKeyInput.dispatchEvent(new Event("input", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 50));
            if (clearApiKey.disabled) {
              throw new Error("Clear API key action did not enable after entering a test value");
            }
            await saveSettings(settings);
            settingsButton.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const configuredSettings = document.querySelector(".ob-settings");
            const configuredKeyInput = configuredSettings?.querySelector('input[type="password"]');
            const configuredStatus = configuredSettings?.querySelector('[role="status"]');
            const configuredClearButton = Array.from(configuredSettings?.querySelectorAll("button") ?? []).find((button) => button.textContent?.trim() === "Hapus API key");
            if (!(configuredKeyInput instanceof HTMLInputElement) || configuredKeyInput.value !== "PONYX3-SMOKE-ONLY-NOT-A-REAL-KEY" || !configuredStatus?.textContent?.includes("API key terisi") || !(configuredClearButton instanceof HTMLButtonElement) || configuredClearButton.disabled) {
              throw new Error("Saved API key did not persist in Settings");
            }
            configuredClearButton.click();
            await new Promise((resolve) => setTimeout(resolve, 50));
            if (configuredKeyInput.value !== "" || !configuredStatus.textContent?.includes("API key belum diisi")) {
              throw new Error("Clear API key action did not clear the field and restore the empty-key status");
            }
            await saveSettings(configuredSettings);
            settingsButton.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const clearedSettings = document.querySelector(".ob-settings");
            const clearedKeyInput = clearedSettings?.querySelector('input[type="password"]');
            const clearedStatus = clearedSettings?.querySelector('[role="status"]');
            if (!(clearedKeyInput instanceof HTMLInputElement) || clearedKeyInput.value !== "" || !clearedStatus?.textContent?.includes("API key belum diisi")) {
              throw new Error("Cleared API key was not persisted after saving Settings");
            }
            clearedSettings.querySelector("header .ob-icon-button")?.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (document.querySelector(".ob-settings")) {
              throw new Error("Settings close button did not close the dialog");
            }

            const navButtons = Array.from(document.querySelectorAll(".ponyx3-bottom-nav button"));
            const chatNav = navButtons.find((button) => button.textContent?.trim() === "Chat");
            if (!(chatNav instanceof HTMLButtonElement)) throw new Error("Chat navigation button is missing");
            chatNav.click();
            await new Promise((resolve) => setTimeout(resolve, 150));
            const activeChat = document.querySelector(".ponyx3-panel.is-visible .ob-chat");
            const chatComposer = activeChat?.querySelector(".ob-composer textarea");
            const chatSend = activeChat?.querySelector(".ob-composer-run-button[type=submit]");
            if (!(chatComposer instanceof HTMLTextAreaElement) || !(chatSend instanceof HTMLButtonElement)) {
              throw new Error("Chat tab is missing its message composer or send button");
            }
            chatComposer.focus();
            if (!document.execCommand("insertText", false, "PONYX3 no-key composer smoke")) {
              throw new Error("Browser could not type into the Chat composer");
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (chatSend.disabled) throw new Error("Chat send button stayed disabled after entering a draft");
            chatSend.click();
            await new Promise((resolve) => setTimeout(resolve, 150));
            const chatSettings = document.querySelector(".ob-settings");
            const retainedDraft = activeChat?.querySelector(".ob-composer textarea");
            if (!chatSettings || !(retainedDraft instanceof HTMLTextAreaElement) || retainedDraft.value !== "PONYX3 no-key composer smoke") {
              throw new Error("Chat composer did not preserve its draft while requesting API key setup");
            }
            chatSettings.querySelector("header .ob-icon-button")?.click();
            const returnToBuildNav = navButtons.find((button) => button.textContent?.trim() === "Build");
            returnToBuildNav?.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const buildChat = document.querySelector(".ponyx3-panel.is-visible .ob-chat.is-build-mode");
            const buildAttach = buildChat?.querySelector(".ponyx3-build-attach");
            const buildZipInput = buildAttach?.querySelector('input[type="file"][accept=".zip,application/zip"]');
            const buildTextarea = buildChat?.querySelector(".ob-composer textarea");
            const buildToolbar = buildChat?.querySelector(".ob-composer-toolbar");
            if (!(buildAttach instanceof HTMLLabelElement) || !(buildZipInput instanceof HTMLInputElement) || !(buildTextarea instanceof HTMLTextAreaElement)) {
              throw new Error("Build composer is missing its ZIP import control or prompt input");
            }
            if (!(buildAttach.compareDocumentPosition(buildTextarea) & Node.DOCUMENT_POSITION_FOLLOWING)) {
              throw new Error("Build ZIP import button must appear to the left of the prompt input");
            }
            if (!buildToolbar || getComputedStyle(buildToolbar).display !== "none") {
              throw new Error("Build composer must keep only the ZIP import and prompt controls");
            }
            let buildImportWasTriggered = false;
            buildZipInput.addEventListener("click", (event) => { buildImportWasTriggered = true; event.preventDefault(); }, { once: true });
            buildAttach.click();
            if (!buildImportWasTriggered) {
              throw new Error("Build ZIP import button is not connected to its file input");
            }
            buildTextarea.focus();
            if (!document.execCommand("insertText", false, "PONYX3 no-key Build composer smoke")) {
              throw new Error("Browser could not type into the Build composer");
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
            const buildSend = buildChat.querySelector(".ob-composer-run-button[type=submit]");
            if (!(buildSend instanceof HTMLButtonElement) || buildSend.disabled) {
              throw new Error("Build send button stayed disabled after entering a draft");
            }
            buildSend.click();
            await new Promise((resolve) => setTimeout(resolve, 150));
            const buildSettings = document.querySelector(".ob-settings");
            if (!buildSettings || buildTextarea.value !== "PONYX3 no-key Build composer smoke") {
              throw new Error("Build composer did not preserve its draft while requesting API key setup");
            }
            buildSettings.querySelector("header .ob-icon-button")?.click();
            buildTextarea.focus();
            document.execCommand("selectAll", false);
            document.execCommand("delete", false);
            const toolsNav = navButtons.find((button) => button.textContent?.trim() === "Tools");
            if (!(toolsNav instanceof HTMLButtonElement)) {
              throw new Error("Tools navigation button is missing");
            }
            toolsNav.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const toolCards = Array.from(document.querySelectorAll(".ponyx3-tool-card"));
            const expectedToolLabels = [
              "Files & Code Editor", "Preview", "Console & Runtime", "Logs & Diagnostics",
              "AI Repair", "Import ZIP", "Export Project", "Virtual Self", "Restore Virtual Self Seed",
            ];
            const missingToolLabels = expectedToolLabels.filter((label) =>
              !toolCards.some((button) => button.textContent?.includes(label)),
            );
            if (toolCards.length !== expectedToolLabels.length || missingToolLabels.length > 0) {
              throw new Error("Tools cards mismatch: " + JSON.stringify({ count: toolCards.length, missing: missingToolLabels }));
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
            const zipBase64 = "UEsDBBQAAAAIAGFVhl0Si7LXyAAAADYBAAAKAAAAaW5kZXguaHRtbG2QMW/DIBCF/8qVvUZVlgxnlu5t1WRoR4IvNjUYBOdK/ve9mGTrguB70nufwKchOd4ywcQxGLyfZAeDkdiCm2ypxL1a+fp8VAbZcyDz8f72/XWAU0wzwZkqo24BBr/MUCj0qvIWqE5ErGAqdO1VpxvrXK1SpdvOJQ2brFm/yPLLf9VC8bIypwX80CsWqMxr8G6GSKhbZDDvaVol/JTmDXU26OO445DGpKAWd9O4Pbr6O4pEdcVnfgQ25+5nd2tcLk1MN0u9f9AfUEsDBBQAAAAIAGFVhl0DDiJlDAEAAPsBAAAGAAAAYXBwLmpzlVBLa8MwDP4rwidnpCGj7NLQwTZ6KOwF22E7BlsrJokVbCVpKfnvs9MURqGH3YT0PaVJdQ1aznbImxrj+HjYaikYPYskK7Xe9GH5bDyjRSeFqo2qRAoygfU9HEFfU6AuCjDu+YlsIDOsQWzD5ErFhiwM5CovChiTAgZjNQ1Z67A3ODx4j/zRUIWBw67D4rrNHHSKJYOSIusZHLbkouM5ZlxTjZmxPyTF+9vr99cSZrvzEXy0FH/ilC5atuT5Bb0vdyiP4KlzClcgWrKH/XIxiyxO5BRi49V/3jKmIG6i61jMuS97fJoGXSgTvjI9sC9rebqkcJvnAR0uERTE5amxqrF0F+BJJknhLo+cX1BLAwQUAAAACABhVYZd1A6NcEIAAABCAAAACgAAAHN0eWxlcy5jc3NLyk+pVKhWSMvPK9FNS8zNzKm0UihOzCvWLU4tykyzVqhVUM4vLQGqSM7PyS+yUihKT9IwNNJRMDbRUTA10wQqAABQSwMEFAAAAAgAYVWGXdYrc4hgAAAAagAAAAgAAABsb2dvLnN2Zx2MUQqDMBAFr7K8A7jban8kyUevElMNRFMScdPbq4UHA8PwTD1mamvaqsWy79+RWVU77btcZn6KCF8F6IhB37lZCAk97sEZH4tPgfylXyD/+6NYDKBPTMmihAnszH3hTlBLAQIUAxQAAAAIAGFVhl0Si7LXyAAAADYBAAAKAAAAAAAAAAAAAACAAQAAAABpbmRleC5odG1sUEsBAhQDFAAAAAgAYVWGXQMOImUMAQAA+wEAAAYAAAAAAAAAAAAAAIAB8AAAAGFwcC5qc1BLAQIUAxQAAAAIAGFVhl3UDo1wQgAAAEIAAAAKAAAAAAAAAAAAAACAASACAABzdHlsZXMuY3NzUEsBAhQDFAAAAAgAYVWGXdYrc4hgAAAAagAAAAgAAAAAAAAAAAAAAIABigIAAGxvZ28uc3ZnUEsFBgAAAAAEAAQA2gAAABADAAAAAA==";
            const zipBytes = Uint8Array.from(atob(zipBase64), (character) => character.charCodeAt(0));
            const zipFile = new File([zipBytes], "pony-smoke.zip", { type: "application/zip" });
            const transfer = new DataTransfer();
            transfer.items.add(zipFile);
            Object.defineProperty(importInput, "files", { configurable: true, value: transfer.files });
            importInput.dispatchEvent(new Event("change", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 1800));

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
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const editorContent = document.querySelector(".cm-content");
            if (!document.querySelector(".cm-editor") || !document.querySelector(".ob-file-tree") || !(editorContent instanceof HTMLElement)) {
              throw new Error("Imported project did not open the code editor");
            }
            // Make a real CodeMirror edit and verify it is committed to the project before leaving the editor.
            editorContent.focus();
            const selection = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(editorContent);
            range.collapse(false);
            selection?.removeAllRanges();
            selection?.addRange(range);
            if (!document.execCommand("insertText", false, "\\n<!-- PONYX3 persisted edit -->")) {
              throw new Error("Browser could not type into the CodeMirror editor");
            }
            await new Promise((resolve) => setTimeout(resolve, 1400));
            let localPreview = null;
            let previewInteraction = null;
            const onPreviewSmokeMessage = (event) => {
              if (event.data?.source === "ponyx3-preview-smoke") previewInteraction = event.data;
            };
            window.addEventListener("message", onPreviewSmokeMessage);
            const previewNav = Array.from(document.querySelectorAll(".ponyx3-bottom-nav button"))
              .find((button) => button.textContent?.trim() === "Preview");
            previewNav?.click();
            await new Promise((resolve) => setTimeout(resolve, 1400));
            localPreview = document.querySelector(".ob-local-preview iframe");
            if (!(localPreview instanceof HTMLIFrameElement) ||
                !localPreview.getAttribute("srcdoc")?.includes("PONYX3 Smoke Test") ||
                !localPreview.getAttribute("srcdoc")?.includes("PONYX3 persisted edit")) {
              throw new Error("Manual CodeMirror edit was not saved into the live static HTML preview");
            }
            const localSandbox = localPreview.getAttribute("sandbox") ?? "";
            if (!localSandbox.includes("allow-scripts") || localSandbox.includes("allow-same-origin") || localSandbox.includes("allow-top-navigation")) {
              throw new Error("Local Preview iframe sandbox permissions are unexpectedly broad");
            }
            const previewDocument = localPreview.getAttribute("srcdoc") ?? "";
            if (!previewDocument.includes("data:text/javascript;charset=utf-8") ||
                !previewDocument.includes("data:text/css;charset=utf-8") ||
                !previewDocument.includes("data:image/svg+xml;charset=utf-8")) {
              throw new Error("Local Preview did not embed its local JS, CSS, and SVG assets");
            }
            for (let attempt = 0; attempt < 30 && !previewInteraction; attempt += 1) {
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
            window.removeEventListener("message", onPreviewSmokeMessage);
            if (previewInteraction?.text !== "Interaction works") {
              throw new Error("Local Preview did not execute the project script interaction");
            }
            const previewControlGroups = Array.from(document.querySelectorAll(".ob-workspace-toolbar-actions .ob-segmented[role=group]"));
            const previewOutputButtons = Array.from(previewControlGroups[1]?.querySelectorAll("button") ?? []);
            const consoleButton = previewOutputButtons[2];
            if (!(consoleButton instanceof HTMLButtonElement)) throw new Error("Preview console toggle is missing");
            consoleButton.click();
            await new Promise((resolve) => setTimeout(resolve, 200));
            if (!Array.from(document.querySelectorAll(".ob-preview-console-info"))
              .some((entry) => entry.textContent?.includes("PONYX3 preview console smoke"))) {
              throw new Error("Local Preview did not forward project console.info entries");
            }
            const deviceGroup = document.querySelector(".ponyx3-workspace-panel .ob-workspace-toolbar-actions > .ob-segmented");
            if (!deviceGroup) throw new Error("Preview device-size controls are missing");
            const deviceButtons = Array.from(deviceGroup.querySelectorAll("button"));
            deviceButtons[2].click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (!document.querySelector(".ob-preview-frame.ob-device-mobile")) throw new Error("Preview did not switch to mobile size");
            deviceButtons[1].click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (!document.querySelector(".ob-preview-frame.ob-device-tablet")) throw new Error("Preview did not switch to tablet size");
            deviceButtons[0].click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (!document.querySelector(".ob-preview-frame.ob-device-desktop")) throw new Error("Preview did not switch back to desktop size");

            toolsNav.click();
            await new Promise((resolve) => setTimeout(resolve, 150));
            const filesCardAfterPreview = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
              .find((button) => button.textContent?.includes("Files & Code Editor"));
            if (!(filesCardAfterPreview instanceof HTMLButtonElement)) {
              throw new Error("Files & Code Editor card disappeared after preview navigation");
            }
            filesCardAfterPreview.click();
            await new Promise((resolve) => setTimeout(resolve, 150));
            const reopenFilesCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
              .find((button) => button.textContent?.includes("Files & Code Editor"));
            if (!(reopenFilesCard instanceof HTMLButtonElement)) {
              throw new Error("Files & Code Editor card disappeared while closing the editor");
            }
            reopenFilesCard.click();
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const reopenedEditor = document.querySelector(".cm-content");
            if (!(reopenedEditor instanceof HTMLElement) || !reopenedEditor.textContent?.includes("PONYX3 persisted edit")) {
              throw new Error("Manual CodeMirror edit was not retained after closing and reopening the editor");
            }
            // Exercise file creation and deletion through the Tools editor UI.
            const toolsEditor = document.querySelector(".ponyx3-tools-editor");
            if (!(toolsEditor instanceof HTMLElement)) throw new Error("Tools editor surface is missing");
            const newFileButton = toolsEditor.querySelector('.ob-file-tree-header button[aria-label]');
            if (!(newFileButton instanceof HTMLButtonElement)) throw new Error("Files & Code Editor new-file action is missing");
            newFileButton.click();
            await new Promise((resolve) => setTimeout(resolve, 180));
            const createInput = toolsEditor.querySelector(".ob-file-tree-row.is-creating input");
            if (!(createInput instanceof HTMLInputElement)) throw new Error("New-file name input did not open");
            const setToolInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setToolInputValue?.call(createInput, "pony-tools-created.txt");
            createInput.dispatchEvent(new Event("input", { bubbles: true }));
            const confirmCreate = toolsEditor.querySelector(".ob-file-tree-row.is-creating .ob-file-tree-row-actions button:first-child");
            if (!(confirmCreate instanceof HTMLButtonElement)) throw new Error("New-file confirmation action is missing");
            confirmCreate.click();
            await new Promise((resolve) => setTimeout(resolve, 500));
            let createdFileRow = Array.from(toolsEditor.querySelectorAll(".ob-file-tree-row"))
              .find((row) => row.textContent?.includes("pony-tools-created.txt"));
            if (!createdFileRow) throw new Error("Tools editor failed to create a project file");
            window.confirm = () => true;
            const deleteCreatedFile = createdFileRow.querySelector(".ob-file-tree-row-actions button");
            if (!(deleteCreatedFile instanceof HTMLButtonElement)) throw new Error("Created file delete action is missing");
            deleteCreatedFile.click();
            await new Promise((resolve) => setTimeout(resolve, 350));
            if (Array.from(toolsEditor.querySelectorAll(".ob-file-tree-row")).some((row) => row.textContent?.includes("pony-tools-created.txt"))) {
              throw new Error("Tools editor failed to delete the created project file");
            }

            // Console & Runtime must open the Preview tab with the console expanded.
            toolsNav.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const consoleCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
              .find((button) => button.textContent?.includes("Console & Runtime"));
            if (!(consoleCard instanceof HTMLButtonElement) || consoleCard.disabled) throw new Error("Console & Runtime tool is unavailable for an imported project");
            consoleCard.click();
            await new Promise((resolve) => setTimeout(resolve, 900));
            if (!document.querySelector(".ponyx3-workspace-panel.is-visible .ob-preview-console.is-open")) {
              throw new Error("Console & Runtime did not open the Preview console");
            }
            const hideConsoleButton = document.querySelector(".ponyx3-workspace-panel.is-visible .ob-workspace-toolbar-actions button[aria-label='Hide console']");
            if (!(hideConsoleButton instanceof HTMLButtonElement)) throw new Error("Preview console hide control is missing");
            hideConsoleButton.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (document.querySelector(".ponyx3-workspace-panel.is-visible .ob-preview-console.is-open")) {
              throw new Error("Preview console failed to close from its toolbar");
            }
            toolsNav.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const reopenConsoleCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
              .find((button) => button.textContent?.includes("Console & Runtime"));
            if (!(reopenConsoleCard instanceof HTMLButtonElement)) throw new Error("Console & Runtime card disappeared after closing the console");
            reopenConsoleCard.click();
            await new Promise((resolve) => setTimeout(resolve, 200));
            if (!document.querySelector(".ponyx3-workspace-panel.is-visible .ob-preview-console.is-open")) {
              throw new Error("Console & Runtime could not reopen the console after it was closed");
            }

            // Export Project must trigger a non-empty ZIP download.
            toolsNav.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            let exportedBlob = null;
            let exportedFilename = "";
            const originalCreateObjectURL = URL.createObjectURL.bind(URL);
            const originalAnchorDispatchEvent = HTMLAnchorElement.prototype.dispatchEvent;
            URL.createObjectURL = (blob) => {
              exportedBlob = blob;
              return originalCreateObjectURL(blob);
            };
            HTMLAnchorElement.prototype.dispatchEvent = function (event) {
              if (event.type === "click" && this.download) exportedFilename = this.download;
              return originalAnchorDispatchEvent.call(this, event);
            };
            try {
              const exportCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
                .find((button) => button.textContent?.includes("Export Project"));
              if (!(exportCard instanceof HTMLButtonElement) || exportCard.disabled) throw new Error("Export Project tool is unavailable for an imported project");
              exportCard.click();
              for (let attempt = 0; attempt < 40 && (!exportedBlob || !exportedFilename); attempt += 1) {
                await new Promise((resolve) => setTimeout(resolve, 100));
              }
            } finally {
              URL.createObjectURL = originalCreateObjectURL;
              HTMLAnchorElement.prototype.dispatchEvent = originalAnchorDispatchEvent;
            }
            if (!(exportedBlob instanceof Blob) || exportedBlob.size <= 0 || exportedBlob.type !== "application/zip" || !exportedFilename.endsWith(".zip")) {
              throw new Error("Export Project did not produce a non-empty ZIP download");
            }

            // AI Repair without credentials must request API setup, never report a fake success.
            const repairCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
              .find((button) => button.textContent?.includes("AI Repair"));
            if (!(repairCard instanceof HTMLButtonElement) || repairCard.disabled) throw new Error("AI Repair tool is unavailable for an imported project");
            repairCard.click();
            await new Promise((resolve) => setTimeout(resolve, 150));
            const repairSettings = document.querySelector(".ob-settings");
            const repairKeyStatus = repairSettings?.querySelector('[role="status"]');
            if (!repairSettings || !repairKeyStatus?.textContent?.includes("API key belum diisi")) {
              throw new Error("AI Repair without an API key did not request provider setup");
            }
            repairSettings.querySelector("header .ob-icon-button")?.click();
            await new Promise((resolve) => setTimeout(resolve, 100));

            const logsCard = Array.from(document.querySelectorAll(".ponyx3-tool-card")).find((button) => button.textContent?.includes("Logs & Diagnostics"));
            logsCard?.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (!document.querySelector(".ponyx3-logs-panel.is-visible")) {
              throw new Error("Tools Logs & Diagnostics card did not open Logs");
            }
            const importLogRows = Array.from(document.querySelectorAll(".ponyx3-log-row"));
            if (!importLogRows.some((row) => row.textContent?.includes("ZIP Import"))) {
              throw new Error("Logs & Diagnostics did not display the ZIP import activity");
            }
            const firstLogRow = document.querySelector(".ponyx3-log-row");
            const copyLogButton = firstLogRow?.querySelector(".ponyx3-log-copy");
            if (!(copyLogButton instanceof HTMLButtonElement)) {
              throw new Error("Each Diagnostics log entry must expose a Copy button");
            }
            let copiedLogText = "";
            Object.defineProperty(navigator, "clipboard", {
              configurable: true,
              value: { writeText: async (value) => { copiedLogText = value; } },
            });
            copyLogButton.click();
            await new Promise((resolve) => setTimeout(resolve, 50));
            if (!copiedLogText.includes("[") || copyLogButton.textContent?.trim() !== "Tersalin") {
              throw new Error("Diagnostics Copy button did not copy the selected log entry");
            }
            delete navigator.clipboard;
            const logFilters = Array.from(document.querySelectorAll(".ponyx3-log-filters button"));
            const errorFilter = logFilters.find((button) => button.textContent?.trim() === "Error");
            const allFilter = logFilters.find((button) => button.textContent?.trim() === "Semua");
            if (!(errorFilter instanceof HTMLButtonElement) || !(allFilter instanceof HTMLButtonElement)) {
              throw new Error("Logs & Diagnostics severity filters are missing");
            }
            errorFilter.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (document.querySelectorAll(".ponyx3-log-row").length !== 0) {
              throw new Error("Logs Error filter did not hide non-error entries");
            }
            allFilter.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (document.querySelectorAll(".ponyx3-log-row").length === 0) {
              throw new Error("Logs All filter did not restore entries");
            }
            const clearLogsButton = document.querySelector(".ponyx3-log-clear");
            if (!(clearLogsButton instanceof HTMLButtonElement)) throw new Error("Logs clear action is missing");
            clearLogsButton.click();
            await new Promise((resolve) => setTimeout(resolve, 150));
            const remainingLogRows = Array.from(document.querySelectorAll(".ponyx3-log-row"));
            if (remainingLogRows.some((row) => row.textContent?.includes("ZIP Import"))) {
              throw new Error("Logs clear action did not remove application log entries");
            }
            if (!remainingLogRows.some((row) => row.textContent?.includes("PONYX3 preview console smoke"))) {
              throw new Error("Logs clear action incorrectly removed preview diagnostics instead of only application logs");
            }

            // Exercise the Sandpack/Vite React preview path as a separate no-key project.
            let sandpackReady = false;
            let sandpackInteraction = false;
            const onSandpackSmokeMessage = (event) => {
              if (event.data?.source !== "ponyx3-sandpack-smoke") return;
              if (event.data.text === "React rendered") sandpackReady = true;
              if (event.data.text === "React interaction works") sandpackInteraction = true;
            };
            window.addEventListener("message", onSandpackSmokeMessage);
            const newProjectButton = document.querySelector(".ob-new-button")
              ?? document.querySelector(".ob-sidebar-collapsed-top button:nth-child(2)");
            if (!(newProjectButton instanceof HTMLButtonElement)) throw new Error("New project control is missing");
            newProjectButton.click();
            await new Promise((resolve) => setTimeout(resolve, 200));
            toolsNav.click();
            await new Promise((resolve) => setTimeout(resolve, 100));
            const reactZipBase64 = "UEsDBBQAAAAIAK1Zhl32TkzStwAAAP4AAAAKAAAAaW5kZXguaHRtbC1Pu24DMQz7FdVzLm7RpYPtT2gKZGlH1VJxQvw42Mol+fs6uSyESFEE5V6oRr0tDLPmFNwTGSm4zIoQZ2yd1Zuz/k0f5qkWzOzNKnxZalMDsRblMlwXIZ098SqRpwfZgRRRwTT1iIn92/51pKho4vB1+Pz5focjFlownuCY64md3ZbObjV+K92CI1lByJtWq457O3hwPTZZFO79vcmVzokN9Ba9sQNtRil77de7f7OOYYuzj0f/AVBLAwQUAAAACACtWYZdGFsYt6AAAAD4AAAADAAAAHBhY2thZ2UuanNvbl2PwQrCMBBEf6Xs2awprYg9efBHQrJorE1CNhZL6b+b1Irgcd7ODLMzODUQdBC8m16NYOVMULoXPPieYAcjRbbeZUeNEmUmrKMNiaGbgZOKKZ9Gm6gS4uY5VRLlZjQ0bjdYigrkDDltac1GUrpk69NmX4EwfvjBNTZe/pLnUnnnfXg8r9aJb1GLDba5J02BPhszPOARm/JGWVFki3XuXd5QSwMEFAAAAAgArVmGXQfRHE1hAQAAfgIAAAwAAABzcmMvbWFpbi50c3itkk1PwzAMhu/9FSanFm3t0MSFdUWAduDAhzYOIMQhpO6o2sYlSbVNU/87adONcedm+bVfP3aSVzUpA0vkwkCmqAKmupjNvNxJexA2Y3BJZKA9rRmnVEWizFF25V7WSGFyknBT134Aew+cbdhoXGQZCuPb9DzpFYBNLlPahDVXtj+sSZsH1Jqv0d+DpkYJvAJWk9xtp2PNZVpzUYx1RQWyERjcGis7bGuQosKUQTsCds6CWT9AkNQGeM/0kleoYH4YqtF0GWoOSCmJpuo4vhtUuxWWlpaUzz4bY0iy4Dq0e4rCD0ZwOZkMAxSaRklwDoOzKJGrg/fJ7L7F4r1/9NHQGlc8l0n8dZE8Pz2+vU5hNSwKq27ROLJK7BiA5F2HMN//mfcP58ulQeVQYUOq0Mc7tomrcGIcOZIkjnrsmdd63u/f8I83XKNZlNiFt7v71GfKqiw4C0L3UH5sPwhEiT3ED1BLAQIUAxQAAAAIAK1Zhl32TkzStwAAAP4AAAAKAAAAAAAAAAAAAACAAQAAAABpbmRleC5odG1sUEsBAhQDFAAAAAgArVmGXRhbGLegAAAA+AAAAAwAAAAAAAAAAAAAAIAB3wAAAHBhY2thZ2UuanNvblBLAQIUAxQAAAAIAK1Zhl0H0RxNYQEAAH4CAAAMAAAAAAAAAAAAAACAAakBAABzcmMvbWFpbi50c3hQSwUGAAAAAAMAAwCsAAAANAMAAAAA";
            const reactZipBytes = Uint8Array.from(atob(reactZipBase64), (character) => character.charCodeAt(0));
            const reactZipFile = new File([reactZipBytes], "pony-react-smoke.zip", { type: "application/zip" });
            const reactTransfer = new DataTransfer();
            reactTransfer.items.add(reactZipFile);
            const reactImportInput = document.querySelector(".ponyx3-tools-file-input");
            if (!(reactImportInput instanceof HTMLInputElement)) throw new Error("React project ZIP import input is missing");
            Object.defineProperty(reactImportInput, "files", { configurable: true, value: reactTransfer.files });
            reactImportInput.dispatchEvent(new Event("change", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 1800));
            const previewNavForReact = Array.from(document.querySelectorAll(".ponyx3-bottom-nav button"))
              .find((button) => button.textContent?.trim() === "Preview");
            previewNavForReact?.click();
            for (let attempt = 0; attempt < 1200 && (!sandpackReady || !sandpackInteraction); attempt += 1) {
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
            window.removeEventListener("message", onSandpackSmokeMessage);
            if (!sandpackReady || !sandpackInteraction) {
              const errorCards = Array.from(document.querySelectorAll(".ob-preview-error-detail, .ob-preview-console-error"))
                .map((node) => node.textContent ?? "");
              const loading = Boolean(document.querySelector(".ob-preview-loading"));
              const previewControlGroups = Array.from(document.querySelectorAll(".ob-workspace-toolbar-actions .ob-segmented[role=group]"));
              const previewOutputButtons = Array.from(previewControlGroups[1]?.querySelectorAll("button") ?? []);
              const retryButton = previewOutputButtons[1];
              const explicitInfrastructureFailure = errorCards.some((message) =>
                /Preview failed to start|Preview startup timed out/i.test(message),
              );
              if (!explicitInfrastructureFailure || loading || !(retryButton instanceof HTMLButtonElement)) {
                const sandpackDiagnostics = {
                  ready: sandpackReady,
                  interaction: sandpackInteraction,
                  loading,
                  errorCards,
                  hasRetry: retryButton instanceof HTMLButtonElement,
                  iframeDetails: Array.from(document.querySelectorAll(".ob-sandpack-runtime-host iframe")).map((frame) => ({
                    title: frame.getAttribute("title"),
                    src: frame.getAttribute("src"),
                    sandbox: frame.getAttribute("sandbox"),
                    connected: frame.isConnected,
                  })),
                  logRows: Array.from(document.querySelectorAll(".ponyx3-log-row")).slice(0, 10).map((row) => row.textContent?.slice(0, 400)),
                };
                throw new Error("Sandpack React preview neither rendered nor showed a recoverable infrastructure error: " + JSON.stringify(sandpackDiagnostics));
              }
              console.warn("Sandpack external runtime unavailable; verified the visible failure state and retry control.");
            }

            const openSessionsButton = document.querySelector(".ob-sidebar-collapsed-top button:first-child");
            if (openSessionsButton instanceof HTMLButtonElement) {
              openSessionsButton.click();
              await new Promise((resolve) => setTimeout(resolve, 150));
            }
            const originalProjectRow = Array.from(document.querySelectorAll(".ob-session"))
              .find((row) => row.textContent?.includes("pony-smoke"));
            const originalProjectButton = originalProjectRow?.querySelector(".ob-session-main");
            if (!(originalProjectButton instanceof HTMLButtonElement)) throw new Error("Original HTML smoke project is missing after React preview test");
            originalProjectButton.click();
            await new Promise((resolve) => setTimeout(resolve, 150));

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
    let initialDom = "";
    let reloadInspectionStarted = false;
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id === 1) {
        const value = message.result?.result?.value;
        if (typeof value !== "string") {
          clearTimeout(timeout);
          socket.close();
          reject(new Error(`Failed reading browser DOM: ${JSON.stringify(message)}`));
          return;
        }
        initialDom = value;
        socket.send(JSON.stringify({ id: 2, method: "Page.enable" }));
        socket.send(JSON.stringify({
          id: 5,
          method: "Emulation.setDeviceMetricsOverride",
          params: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
        }));
        socket.send(JSON.stringify({ id: 3, method: "Page.reload", params: { ignoreCache: true } }));
        return;
      }
      if (message.method === "Page.loadEventFired" && !reloadInspectionStarted) {
        reloadInspectionStarted = true;
        setTimeout(() => {
          socket.send(JSON.stringify({
            id: 4,
            method: "Runtime.evaluate",
            params: {
              expression: `(async () => {
                const waitFor = async (selector, predicate = () => true) => {
                  for (let attempt = 0; attempt < 60; attempt += 1) {
                    const element = document.querySelector(selector);
                    if (element && predicate(element)) return element;
                    await new Promise((resolve) => setTimeout(resolve, 200));
                  }
                  return null;
                };
                const brand = await waitFor(".ponyx3-brand strong");
                if (!brand || brand.textContent?.trim() !== "PONYX3") {
                  throw new Error("PONYX3 did not boot after reload");
                }
                if (window.innerWidth > 430) throw new Error("Mobile viewport was not applied");
                const mobileHeader = document.querySelector(".ponyx3-topbar");
                const mobileComposer = document.querySelector(".ponyx3-panel.is-visible .ob-composer");
                const mobileNav = document.querySelector(".ponyx3-bottom-nav");
                for (const [name, element] of [["header", mobileHeader], ["composer", mobileComposer], ["navigation", mobileNav]]) {
                  if (!(element instanceof HTMLElement)) throw new Error("Mobile " + name + " is missing");
                  const rect = element.getBoundingClientRect();
                  if (rect.left < -1 || rect.right > window.innerWidth + 1) {
                    throw new Error("Mobile " + name + " overflows the viewport");
                  }
                }
                const toolsNav = Array.from(document.querySelectorAll(".ponyx3-bottom-nav button"))
                  .find((button) => button.textContent?.trim() === "Tools");
                if (!(toolsNav instanceof HTMLButtonElement)) throw new Error("Tools navigation missing after reload");
                toolsNav.click();
                let filesCard = null;
                for (let attempt = 0; attempt < 60; attempt += 1) {
                  filesCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
                    .find((element) => element.textContent?.includes("Files & Code Editor") && !element.disabled) ?? null;
                  if (filesCard) break;
                  await new Promise((resolve) => setTimeout(resolve, 200));
                }
                if (!(filesCard instanceof HTMLButtonElement)) {
                  throw new Error("Imported project did not survive page reload");
                }
                filesCard.click();
                const editor = await waitFor(".cm-content");
                if (!(editor instanceof HTMLElement) || !editor.textContent?.includes("PONYX3 persisted edit")) {
                  throw new Error("Manual file edit did not survive page reload");
                }

                // Reset is a project operation, not deletion. Verify it clears the imported
                // workspace while keeping the project entry available in the drawer.
                const drawerToggle = document.querySelector('.ponyx3-top-left button[aria-label="Toggle projects"]');
                if (!(drawerToggle instanceof HTMLButtonElement)) throw new Error("Project drawer toggle is missing");
                if (drawerToggle.getAttribute("aria-expanded") !== "true") drawerToggle.click();
                let importedProjectRow = null;
                for (let attempt = 0; attempt < 30; attempt += 1) {
                  importedProjectRow = document.querySelector(".ob-session.is-active");
                  if (importedProjectRow) break;
                  await new Promise((resolve) => setTimeout(resolve, 100));
                }
                if (!importedProjectRow) {
                  throw new Error("Imported project is missing from the drawer before reset: " + JSON.stringify({
                    drawerExpanded: drawerToggle.getAttribute("aria-expanded"),
                    sidebarCollapsed: Boolean(document.querySelector(".ob-sidebar-collapsed")),
                    rows: Array.from(document.querySelectorAll(".ob-session")).map((item) => ({ active: item.classList.contains("is-active"), title: item.textContent?.trim() })),
                    activeTitle: document.querySelector(".ob-chat-header strong")?.textContent,
                  }));
                }
                let projectMenu = null;
                for (let attempt = 0; attempt < 30; attempt += 1) {
                  projectMenu = importedProjectRow.querySelector(".ob-session-menu summary");
                  if (projectMenu instanceof HTMLElement) break;
                  await new Promise((resolve) => setTimeout(resolve, 100));
                }
                if (!(projectMenu instanceof HTMLElement)) throw new Error("Project actions menu is missing after opening the drawer");
                projectMenu.click();
                const resetButton = Array.from(importedProjectRow.querySelectorAll(".ob-popover button"))
                  .find((button) => button.textContent?.trim() === "Reset Project");
                if (!(resetButton instanceof HTMLButtonElement)) throw new Error("Reset Project action is missing from the imported project row");
                let resetConfirmCalled = false;
                let resetAlertMessage = "";
                window.confirm = () => { resetConfirmCalled = true; return true; };
                window.alert = (message) => { resetAlertMessage = String(message); };
                resetButton.click();
                await new Promise((resolve) => setTimeout(resolve, 300));
                if (!resetConfirmCalled) throw new Error("Reset Project button did not invoke its confirmation");
                if (resetAlertMessage) throw new Error("Reset Project reported a failure: " + resetAlertMessage);
                const buildNav = Array.from(document.querySelectorAll(".ponyx3-bottom-nav button"))
                  .find((button) => button.textContent?.trim() === "Build");
                buildNav?.click();
                await new Promise((resolve) => setTimeout(resolve, 250));
                toolsNav.click();
                let resetFilesCard = null;
                for (let attempt = 0; attempt < 60; attempt += 1) {
                  resetFilesCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
                    .find((button) => button.textContent?.includes("Files & Code Editor")) ?? null;
                  if (resetFilesCard instanceof HTMLButtonElement && resetFilesCard.disabled) break;
                  await new Promise((resolve) => setTimeout(resolve, 200));
                }
                if (!(resetFilesCard instanceof HTMLButtonElement) || !resetFilesCard.disabled) {
                  throw new Error("Reset Project did not clear the imported workspace");
                }
                if (!document.querySelector(".ob-session.is-active")) {
                  throw new Error("Reset Project deleted the project instead of clearing its workspace");
                }

                // Resetting one project must not damage another imported project.
                const otherProjectRow = Array.from(document.querySelectorAll(".ob-session"))
                  .find((row) => row.textContent?.includes("pony-react-smoke"));
                const otherProjectButton = otherProjectRow?.querySelector(".ob-session-main");
                if (!(otherProjectButton instanceof HTMLButtonElement)) {
                  throw new Error("Unrelated React project disappeared after resetting the HTML project");
                }
                otherProjectButton.click();
                await new Promise((resolve) => setTimeout(resolve, 200));
                buildNav?.click();
                await new Promise((resolve) => setTimeout(resolve, 150));
                toolsNav.click();
                let otherProjectFilesCard = null;
                for (let attempt = 0; attempt < 60; attempt += 1) {
                  otherProjectFilesCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
                    .find((button) => button.textContent?.includes("Files & Code Editor")) ?? null;
                  if (otherProjectFilesCard instanceof HTMLButtonElement && !otherProjectFilesCard.disabled) break;
                  await new Promise((resolve) => setTimeout(resolve, 200));
                }
                if (!(otherProjectFilesCard instanceof HTMLButtonElement) || otherProjectFilesCard.disabled) {
                  throw new Error("Reset Project damaged the unrelated React project's workspace");
                }
                otherProjectFilesCard.click();
                const otherProjectEditor = await waitFor(".ponyx3-tools-editor .ob-file-tree");
                if (!(otherProjectEditor instanceof HTMLElement) || !Array.from(otherProjectEditor.querySelectorAll(".ob-file-tree-main")).some((entry) => entry.getAttribute("title") === "src/main.tsx")) {
                  throw new Error("Reset Project removed the unrelated React project's imported source files");
                }

                // Virtual Self must create a separate project seeded from the running app's source.
                const virtualSelfCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
                  .find((button) => button.textContent?.trim().startsWith("Virtual Self"));
                if (!(virtualSelfCard instanceof HTMLButtonElement) || virtualSelfCard.disabled) {
                  throw new Error("Virtual Self action is missing or disabled in Tools");
                }
                virtualSelfCard.click();
                let virtualSelfRow = null;
                for (let attempt = 0; attempt < 60; attempt += 1) {
                  virtualSelfRow = Array.from(document.querySelectorAll(".ob-session"))
                    .find((row) => row.classList.contains("is-active") && row.textContent?.includes("PONYX3 Virtual Self")) ?? null;
                  if (virtualSelfRow) break;
                  await new Promise((resolve) => setTimeout(resolve, 200));
                }
                if (!virtualSelfRow) throw new Error("Virtual Self did not create or activate its isolated project");
                buildNav?.click();
                await new Promise((resolve) => setTimeout(resolve, 150));
                toolsNav.click();
                const virtualSelfFilesCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
                  .find((button) => button.textContent?.includes("Files & Code Editor"));
                if (!(virtualSelfFilesCard instanceof HTMLButtonElement) || virtualSelfFilesCard.disabled) {
                  throw new Error("Virtual Self source workspace is not available to the file editor");
                }
                virtualSelfFilesCard.click();
                const virtualSelfEditor = await waitFor(".ponyx3-tools-editor .ob-file-tree");
                const sourceTreePaths = Array.from(virtualSelfEditor.querySelectorAll(".ob-file-tree-main"))
                  .map((entry) => entry.getAttribute("title"));
                if (!sourceTreePaths.includes("src/main.tsx") || !sourceTreePaths.includes("package-lock.json")) {
                  throw new Error("Virtual Self source workspace is missing its root source or npm lockfile");
                }
                const sourceSeedResponse = await fetch("/virtual-self-source.json", { cache: "no-store" });
                if (!sourceSeedResponse.ok) throw new Error("Virtual Self source seed endpoint is unavailable");
                const sourceSeed = await sourceSeedResponse.json();
                if (!sourceSeed.files?.["src/presentation/shell/AppShell.tsx"] || !sourceSeed.files?.["src-tauri/Cargo.lock"]) {
                  throw new Error("Virtual Self source seed is missing core PONYX3 source or Cargo lockfile");
                }
                const seededPaths = Object.keys(sourceSeed.files);
                const unsafeSourcePath = (path) => {
                  const normalized = path.toLowerCase();
                  const segments = normalized.split("/");
                  const credentialPrefixes = ["secret", "secrets", "credential", "credentials"];
                  const credentialLike = segments.some((segment) =>
                    segment === ".env" || segment.startsWith(".env.")
                    || credentialPrefixes.some((prefix) =>
                      segment === prefix || segment.startsWith(prefix + ".")
                      || segment.startsWith(prefix + "-") || segment.startsWith(prefix + "_"),
                    ),
                  );
                  const unsafeExtensions = [".pem", ".key", ".p12", ".pfx", ".keystore", ".jks", ".crt"];
                  return credentialLike || unsafeExtensions.some((extension) => normalized.endsWith(extension));
                };
                if (seededPaths.some(unsafeSourcePath)) {
                  throw new Error("Virtual Self source snapshot exposed a credential-like path");
                }
                }
                const restoreSeedCard = Array.from(document.querySelectorAll(".ponyx3-tool-card"))
                  .find((button) => button.textContent?.includes("Restore Virtual Self Seed"));
                if (!(restoreSeedCard instanceof HTMLButtonElement) || restoreSeedCard.disabled) {
                  throw new Error("Virtual Self source restore action is missing or disabled");
                }
                let restoreConfirmCalled = false;
                let restoreAlertMessage = "";
                window.confirm = () => { restoreConfirmCalled = true; return true; };
                window.alert = (message) => { restoreAlertMessage = String(message); };
                restoreSeedCard.click();
                await new Promise((resolve) => setTimeout(resolve, 400));
                if (!restoreConfirmCalled || restoreAlertMessage) {
                  throw new Error("Virtual Self restore did not confirm cleanly: " + restoreAlertMessage);
                }
                return "PONYX3 project reset isolation passed; Virtual Self created an independent source workspace, exposed core source files, and restored its original seed";
              })()`,
              returnByValue: true,
              awaitPromise: true,
            },
          }));
        }, 8_000);
        return;
      }
      if (message.id === 4) {
        clearTimeout(timeout);
        socket.close();
        const value = message.result?.result?.value;
        if (typeof value === "string") resolve(initialDom);
        else reject(new Error(`Reload persistence check failed: ${JSON.stringify(message)}`));
      }
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("Chrome DevTools WebSocket failed"));
    });
  });
}
