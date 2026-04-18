import { AuthRequiredError, fetchChanges } from "./api";
import { clearTokens, handleCallback, loadTokens, startLogin } from "./oauth";
import { renderFeed } from "./feed";

const app = document.getElementById("app")!;

async function boot() {
  try {
    await handleCallback();
  } catch (err) {
    renderError(err);
    return;
  }

  if (!loadTokens()) {
    renderLogin();
    return;
  }

  renderPanel();
  void loadFeed();
}

function renderLogin() {
  app.innerHTML = `
    <div class="login">
      <h1>dstash panel</h1>
      <p>Sign in with your DiapStash account to view your recent changes.</p>
      <button class="primary" id="login-btn">Sign in</button>
    </div>
  `;
  app.querySelector<HTMLButtonElement>("#login-btn")!.addEventListener("click", () => {
    startLogin().catch(renderError);
  });
}

function renderPanel() {
  app.innerHTML = `
    <header class="topbar">
      <h1>Recent changes</h1>
      <div class="actions">
        <button id="refresh-btn">Refresh</button>
        <button id="logout-btn">Sign out</button>
      </div>
    </header>
    <div class="status" id="status"></div>
    <div id="feed"></div>
  `;
  app.querySelector<HTMLButtonElement>("#refresh-btn")!.addEventListener("click", () => void loadFeed());
  app.querySelector<HTMLButtonElement>("#logout-btn")!.addEventListener("click", () => {
    clearTokens();
    renderLogin();
  });
}

async function loadFeed() {
  const status = document.getElementById("status");
  const feed = document.getElementById("feed");
  if (!status || !feed) return;

  const refreshBtn = document.getElementById("refresh-btn") as HTMLButtonElement | null;
  if (refreshBtn) refreshBtn.disabled = true;
  status.classList.remove("error");
  status.textContent = "Loading…";

  try {
    const page = await fetchChanges({ size: 25 });
    status.textContent = `${page.count} of ${page.totalCount} changes`;
    await renderFeed(feed, page.data);
  } catch (err) {
    if (err instanceof AuthRequiredError) {
      renderLogin();
      return;
    }
    status.classList.add("error");
    status.textContent = err instanceof Error ? err.message : String(err);
  } finally {
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

function renderError(err: unknown) {
  app.innerHTML = `
    <div class="login">
      <h1>dstash panel</h1>
      <p class="status error">${err instanceof Error ? err.message : String(err)}</p>
      <button class="primary" id="retry-btn">Try again</button>
    </div>
  `;
  app.querySelector<HTMLButtonElement>("#retry-btn")!.addEventListener("click", () => {
    clearTokens();
    location.assign("/");
  });
}

void boot();
