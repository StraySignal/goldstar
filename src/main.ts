import { handleCallback } from "./oauth";
import { errorText, escapeHtml } from "./util";
import { renderAdminGate } from "./views/admin";
import { renderPublic, stopPublicRefresh } from "./views/public";

const app = document.getElementById("app")!;

function navigate(path: string) {
  if (location.pathname !== path) history.pushState(null, "", path);
  void route();
}

async function route() {
  stopPublicRefresh();
  if (location.pathname === "/admin") await renderAdminGate(app, navigate);
  else renderPublic(app);
}

function renderError(err: unknown) {
  app.innerHTML = `
    <div class="login">
      <h1>dstash panel</h1>
      <p class="status error">${escapeHtml(errorText(err))}</p>
      <button class="primary" id="retry-btn">Back to admin</button>
    </div>
  `;
  app.querySelector("#retry-btn")!.addEventListener("click", () => navigate("/admin"));
}

async function boot() {
  try {
    // OAuth providers redirect back to "/"; finish the sign-in, then go to admin
    if (await handleCallback()) {
      navigate("/admin");
      return;
    }
  } catch (err) {
    renderError(err);
    return;
  }
  await route();
}

window.addEventListener("popstate", () => void route());
void boot();
