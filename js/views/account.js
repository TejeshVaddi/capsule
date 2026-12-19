import { cloudConfigured } from "../config.js?v=0298610a2a";
import { currentUser, sendSignInCode, verifySignInCode, signOut, getReminderPref, setReminderPref } from "../cloud.js?v=0298610a2a";
import { refreshDataMode, localEntryCount, db } from "../data.js?v=0298610a2a";
import { toast, escapeHtml, el, guideHtml, noteAbove, clearNoteAbove } from "../ui.js?v=0298610a2a";
import { icon } from "../icons.js?v=0298610a2a";
import { deleteCloudAccount, wipeLocalData, STEPS } from "../deletion.js?v=0298610a2a";
import { startWalkthrough, startGuidedSession } from "../walkthrough.js?v=0298610a2a";
import { getDailyPlan } from "../daily.js?v=0298610a2a";
import { getRhythmSetting, setRhythmSetting, rhythmFrom } from "../rhythm.js?v=0298610a2a";
import { openPrivacyPolicy, POLICY_VERSION } from "../privacy.js?v=0298610a2a";
import { openTerms, TERMS_VERSION } from "../terms.js?v=0298610a2a";
import { getAccountType, setAccountType, isCentre, activeProfileId, getProfile, ageFrom, dateOfBirth } from "../profiles.js?v=0298610a2a";
import { db as localDb } from "../db.js?v=0298610a2a";
import { photoUrl } from "../ui.js?v=0298610a2a";

export async function renderAccountView(root, { navigate }) {
  root.innerHTML = "";

  // A resident's Capsule is theirs, so this tab is about them: who Capsule
  // has them down as, and nothing else. The account behind it belongs to
  // the centre, and a resident has no business being shown its sign-in, its
  // email address, or a button that would delete everybody.
  if ((await isCentre()) && activeProfileId()) {
    return renderResidentCard(root, await getProfile(activeProfileId()));
  }

  if (!cloudConfigured()) {
    root.appendChild(el(`
      <div class="glass-panel">
        <div class="section-title"><h2>Account</h2><span class="pill">${icon("device")} Device-only mode</span></div>
        <p>Capsule is currently keeping everything <strong>privately on this device</strong>. No account needed, nothing leaves your browser.</p>
        <p class="muted">Accounts and cloud sync are available once the app is connected to its cloud service. If you're the person running this app, see the "Going live" section of the README to switch it on.</p>
      </div>
    `));
    appendRhythmCard(root);
    appendTourCard(root, navigate);
    appendLocalDangerZone(root, navigate);
    return;
  }

  const user = await currentUser();
  if (user) {
    await renderSignedIn(root, user, navigate);
  } else {
    renderSignIn(root, navigate);
  }
}

/** Only what was filled in about this person: their name, their day of
    birth, their photograph. Nothing is added and nothing is worked out. */
async function renderResidentCard(root, profile) {
  if (!profile) {
    root.appendChild(el(`<div class="glass-panel"><h2>Your details</h2><p class="muted">Nothing is on file yet.</p></div>`));
    return;
  }
  const age = ageFrom(profile.dob);
  const born = dateOfBirth(profile.dob);
  const panel = el(`
    <div class="glass-panel">
      <h2>Your details</h2>
      ${guideHtml("This is what Capsule has you down as. If anything is wrong, tell whoever helps you and they can change it.")}
      <div class="resident-head">
        <span class="resident-face resident-face-lg" data-slot="face" aria-hidden="true">${escapeHtml(initials(profile.name))}</span>
        <div class="resident-id">
          <h3>${escapeHtml(profile.name)}</h3>
          ${born ? `<p class="muted">Born ${escapeHtml(born.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }))}${age !== null ? `, age ${age}` : ""}</p>` : `<p class="muted">No date of birth on file.</p>`}
        </div>
      </div>
    </div>`);
  root.appendChild(panel);

  const face = panel.querySelector('[data-slot="face"]');
  if (profile.photoId) {
    const photo = await localDb.getPhoto(profile.photoId).catch(() => null);
    if (photo?.blob) {
      face.innerHTML = `<img src="${photoUrl(photo.blob)}" alt="" />`;
      face.classList.add("has-photo");
    }
  }
}

function initials(name) {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

async function renderSignedIn(root, user, navigate) {
  // Which kind of account this is has to be settled before anything else:
  // a care centre's screen is a different app from a person's.
  if (!(await getAccountType())) {
    return renderAccountKind(root, user, navigate);
  }
  const centre = await isCentre();
  const panel = el(`
    <div class="stack">
      <div class="glass-panel">
        <div class="section-title"><h2>Account</h2><span class="pill pill-blue">${icon("cloud")} Signed in</span></div>
        <p class="lead"><strong>${escapeHtml(user.email)}</strong></p>
        <p class="muted">Your journal is saved to your account, so it's there even if you change devices.</p>
        <div class="button-row">
          <button class="btn btn-secondary" data-slot="signout">${icon("signOut")} Sign out</button>
        </div>
      </div>
    </div>
  `);
  root.appendChild(panel);

  panel.querySelector('[data-slot="signout"]').addEventListener("click", async () => {
    await signOut();
    await refreshDataMode();
    toast("Signed out. Capsule is back to device-only mode.");
    navigate("account");
  });

  appendReminderCard(root);
  // How often you use Capsule is a personal setting: in a centre each
  // resident has their own rhythm, read from their own entries.
  if (!centre) appendRhythmCard(root);
  appendTourCard(root, navigate);
  appendCloudDangerZone(root, navigate);
}

/**
 * The one question asked after a first sign-in. Everything downstream
 * follows from it, so it is asked plainly, once, and can be changed later.
 */
function renderAccountKind(root, user, navigate) {
  const panel = el(`
    <div class="glass-panel narrow-panel">
      <h2>How will Capsule be used?</h2>
      ${guideHtml("Choose the one that fits. You can change this later on this page.")}
      <p class="muted">Signed in as <strong>${escapeHtml(user.email)}</strong>.</p>
      <div class="kind-choice">
        <button class="glass-card kind-card" type="button" data-kind="personal">
          <strong class="lead">${icon("user")} For myself</strong>
          <span class="muted">One journal, one streak, one set of activities. Capsule works exactly as it does now.</span>
        </button>
        <button class="glass-card kind-card" type="button" data-kind="centre">
          <strong class="lead">${icon("home")} For a care centre</strong>
          <span class="muted">Add the people you look after, each with their own Capsule, their own streak and their own activities, all under this one account.</span>
          <span class="muted kind-note">Staff who can sign in can read what a resident writes, so each person needs to have agreed. See the Privacy Policy.</span>
        </button>
      </div>
    </div>`);
  root.appendChild(panel);
  for (const btn of panel.querySelectorAll(".kind-card")) {
    btn.addEventListener("click", async () => {
      await setAccountType(btn.dataset.kind);
      toast(btn.dataset.kind === "centre" ? "Set up for a care centre." : "Set up for your own journal.");
      navigate(btn.dataset.kind === "centre" ? "residents" : "account");
    });
  }
}

/* ---------- Evening reminder ---------- */

function appendReminderCard(root) {
  const card = el(`
    <div class="glass-card space-above">
      <h3>Evening reminder</h3>
      <p class="muted">If you have not finished the day's list by 7pm, Capsule can send you a short email. Off unless you turn it on.</p>
      <label class="ack-row compact">
        <input type="checkbox" data-slot="reminder" />
        <span data-slot="reminder-label">Email me a reminder at 7pm</span>
      </label>
    </div>
  `);
  root.appendChild(card);

  const box = card.querySelector('[data-slot="reminder"]');
  const label = card.querySelector('[data-slot="reminder-label"]');

  getReminderPref().then((pref) => {
    box.checked = Boolean(pref?.enabled);
  }).catch(() => {});

  box.addEventListener("change", async () => {
    const wanted = box.checked;
    box.disabled = true;
    try {
      await setReminderPref(wanted);
      label.textContent = wanted ? "Reminders are on" : "Email me a reminder at 7pm";
      toast(wanted ? "Reminders are on." : "Reminders are off.");
    } catch (err) {
      console.error(err);
      box.checked = !wanted;
      toast("Could not save that. Please try again.");
    } finally {
      box.disabled = false;
    }
  });
}

/* ---------- Replayable tour ---------- */

/**
 * How often Capsule is used. Everything that counts time follows this: the
 * streak, how soon an activity comes round again, and the wording. Capsule
 * works it out from the entries by itself; this is for saying so outright.
 */
const RHYTHM_CHOICES = [
  { value: "auto", label: "Let Capsule work it out" },
  { value: "daily", label: "Most days" },
  { value: "weekly", label: "Once a week" },
];

function appendRhythmCard(root) {
  const card = el(`
    <div class="glass-card space-above">
      <h3>How often you use Capsule</h3>
      <p class="muted">Capsule fits itself around this. Once a week is a perfectly good way to use it, and the streak then counts weeks instead of days.</p>
      <div class="button-row" data-slot="choices"></div>
      <p class="muted" data-slot="note"></p>
    </div>
  `);
  // Appended straight away, then filled in. Waiting for the saved setting
  // first put this card below the footer, at the very bottom of the page.
  root.appendChild(card);
  const note = card.querySelector('[data-slot="note"]');
  const choices = card.querySelector('[data-slot="choices"]');
  let detected = { unit: "day" };

  const paint = (value) => {
    choices.querySelectorAll("button").forEach((b) => {
      const on = b.dataset.value === value;
      b.className = `btn ${on ? "btn-primary" : "btn-secondary"}`;
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    note.textContent = value === "auto"
      ? `Capsule is going by your entries, and right now it reads them as ${detected.unit === "week" ? "about once a week" : "most days"}.`
      : "";
  };

  for (const c of RHYTHM_CHOICES) {
    const b = el(`<button class="btn btn-secondary" type="button" data-value="${c.value}">${escapeHtml(c.label)}</button>`);
    b.addEventListener("click", async () => {
      await setRhythmSetting(c.value);
      paint(c.value);
      toast(c.value === "weekly" ? "Capsule will count weeks." : c.value === "daily" ? "Capsule will count days." : "Capsule will work it out from your entries.");
    });
    choices.appendChild(b);
  }
  Promise.all([getRhythmSetting(), db.allEntries().catch(() => [])]).then(([setting, entries]) => {
    detected = rhythmFrom(entries, "auto");
    paint(setting);
  });
}

function appendTourCard(root, navigate) {
  const card = el(`
    <div class="glass-card space-above">
      <h3>Show me around again</h3>
      <p class="muted">A reminder of what Capsule is for, and then today's visit done together, one step at a time. It opens by itself the very first time and never again, so this button is the way back to it.</p>
      <button class="btn btn-secondary" data-slot="tour">Start the tour</button>
    </div>
  `);
  const btn = card.querySelector('[data-slot="tour"]');
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      // What Capsule is for, then the same walk through a real visit that
      // the first run gets. Asking for it is not the same as never having
      // seen it, so nothing here clears the "seen" mark: this is a replay,
      // and the next launch must still open straight onto Home.
      await startWalkthrough();
      const plan = await getDailyPlan().catch(() => null);
      const left = plan?.tasks?.some((t) => !t.done && (t.key !== "recall" || plan.recallAvailable));
      if (!left) {
        toast("Everything on today's list is already done, so there is nothing left to walk through. Tap this again tomorrow to be led through a visit.");
        return;
      }
      await startGuidedSession({ navigate });
      await navigate("home");
    } finally {
      btn.disabled = false;
    }
  });
  root.appendChild(card);
}

/* ---------- Danger zone ---------- */

function dangerZone(title, bodyHtml) {
  return el(`
    <div class="danger-zone">
      <hr class="danger-rule" />
      <h3 class="danger-title">${title}</h3>
      ${bodyHtml}
      <hr class="danger-rule" />
    </div>
  `);
}

function appendCloudDangerZone(root, navigate) {
  const zone = dangerZone("Delete my account", `
    <p class="muted">This permanently deletes your account, all journal entries, all photos, and all speech metrics. This cannot be undone.</p>
    <button class="btn btn-danger" data-slot="delete">Delete my account</button>
  `);
  zone.querySelector('[data-slot="delete"]').addEventListener("click", () => {
    openDeleteFlow({ mode: "cloud", navigate });
  });
  root.appendChild(zone);
}

function appendLocalDangerZone(root, navigate) {
  const zone = dangerZone("Delete my data", `
    <p class="muted">This permanently deletes every journal entry, photo, and metric stored on this device. This cannot be undone.</p>
    <button class="btn btn-danger" data-slot="delete">Delete my data</button>
  `);
  zone.querySelector('[data-slot="delete"]').addEventListener("click", () => {
    openDeleteFlow({ mode: "local", navigate });
  });
  root.appendChild(zone);
}

/* ---------- Multi-step deletion flow ---------- */

export function openDeleteFlow({ mode, navigate }) {
  const isLocal = mode === "local";
  const overlay = document.createElement("div");
  overlay.className = "overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  document.body.appendChild(overlay);

  const close = () => overlay.remove();

  /* Step 1: what will be removed */
  function stepWarn() {
    overlay.innerHTML = `
      <div class="glass-panel delete-panel">
        <h2>${isLocal ? "Delete all your Capsule data?" : "Delete your Capsule account?"}</h2>
        <p>This will permanently delete:</p>
        <ul class="delete-list">
          <li>All your journal entries</li>
          <li>All your uploaded photos</li>
          <li>All your speech and memory trends</li>
          ${isLocal ? "" : "<li>Your account and sign-in</li>"}
        </ul>
        <p class="delete-warn">This cannot be undone. We recommend this only if you're sure. There is no way to recover this data afterward.</p>
        <div class="delete-actions">
          <button class="btn btn-secondary btn-large" data-slot="cancel">Cancel</button>
          <button class="btn btn-danger btn-large" data-slot="continue">Continue</button>
        </div>
      </div>`;
    overlay.querySelector('[data-slot="cancel"]').addEventListener("click", close);
    overlay.querySelector('[data-slot="continue"]').addEventListener("click", stepConfirm);
  }

  /* Step 2: type DELETE */
  function stepConfirm() {
    overlay.innerHTML = `
      <div class="glass-panel delete-panel">
        <h2>Are you certain?</h2>
        <p>To confirm, type <strong>DELETE</strong> below.</p>
        <input class="confirm-input" type="text" data-slot="confirm" autocomplete="off" autocapitalize="characters"
               spellcheck="false" aria-label="Type DELETE to confirm"
               />
        <div class="delete-actions">
          <button class="btn btn-secondary btn-large" data-slot="cancel">Cancel</button>
          <button class="btn btn-danger btn-large" data-slot="go" disabled>
            ${isLocal ? "Permanently delete my data" : "Permanently delete my account"}
          </button>
        </div>
      </div>`;
    const input = overlay.querySelector('[data-slot="confirm"]');
    const go = overlay.querySelector('[data-slot="go"]');
    input.addEventListener("input", () => {
      go.disabled = input.value !== "DELETE";
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !go.disabled) go.click();
    });
    overlay.querySelector('[data-slot="cancel"]').addEventListener("click", close);
    go.addEventListener("click", stepRun);
    input.focus();
  }

  /* Step 3: run it, showing each step honestly */
  async function stepRun() {
    const steps = isLocal ? [{ key: "local", label: "Removing your data" }] : STEPS;
    overlay.innerHTML = `
      <div class="glass-panel delete-panel">
        <h2>${isLocal ? "Deleting your data..." : "Deleting your account..."}</h2>
        <ul class="delete-progress" data-slot="progress">
          ${steps.map((s) => `<li data-step="${s.key}"><span class="step-mark"></span> ${s.label}</li>`).join("")}
        </ul>
        <p class="muted">Please keep this window open.</p>
      </div>`;

    const paint = (state) => {
      for (const [key, info] of Object.entries(state)) {
        const li = overlay.querySelector(`[data-step="${key}"]`);
        if (!li) continue;
        li.classList.remove("running", "done", "failed");
        li.classList.add(info.status);
        const mark = li.querySelector(".step-mark");
        mark.textContent = info.status === "done" ? "✓" : info.status === "failed" ? "×" : "";
      }
    };

    if (isLocal) {
      paint({ local: { status: "running" } });
      try {
        await wipeLocalData();
        paint({ local: { status: "done" } });
        stepDone({ ok: true, steps: {} });
      } catch (err) {
        console.error(err);
        const message = String(err?.message || "");
        const detail = message.startsWith("blocked")
          ? "Capsule is open in another tab or window. Please close it, then try again."
          : message.startsWith("wipe-incomplete")
            ? "some entries could not be removed"
            : "could not clear this device";
        paint({ local: { status: "failed" } });
        stepDone({ ok: false, steps: { local: { status: "failed", detail } } });
      }
      return;
    }

    const result = await deleteCloudAccount(paint);
    stepDone(result);
  }

  /* Step 4: outcome, told truthfully */
  function stepDone(result) {
    if (result.ok) {
      overlay.innerHTML = `
        <div class="glass-panel delete-panel is-done">
          <div class="delete-done-mark">${icon("check")}</div>
          <h2>${isLocal ? "Your data has been deleted." : "Your account and all data have been deleted."}</h2>
          <p>Thank you for using Capsule.</p>
          <button class="btn btn-primary btn-large" data-slot="finish">
            ${isLocal ? "Start again" : "Return to sign-in"}
          </button>
        </div>`;
      overlay.querySelector('[data-slot="finish"]').addEventListener("click", async () => {
        close();
        await refreshDataMode();
        // "Start again" begins at Home, the first step of a day; a deleted
        // account goes back to signing in.
        navigate(isLocal ? "home" : "account");
      });
      return;
    }

    const failed = Object.entries(result.steps || {}).filter(([, s]) => s.status === "failed");
    const done = Object.entries(result.steps || {}).filter(([, s]) => s.status === "done");
    overlay.innerHTML = `
      <div class="glass-panel delete-panel">
        <h2>Deletion did not fully finish</h2>
        <p>We do not want to tell you your data is gone when some of it is not. Here is exactly what happened:</p>
        <ul class="delete-progress">
          ${done.map(([k]) => `<li class="done"><span class="step-mark">✓</span> ${labelFor(k)}: removed</li>`).join("")}
          ${failed.map(([k, s]) => `<li class="failed"><span class="step-mark">×</span> ${labelFor(k)}: ${escapeHtml(s.detail || "did not complete")}</li>`).join("")}
        </ul>
        <p class="muted">This is usually a connection problem. Trying again is safe: anything already removed stays removed.</p>
        <div class="delete-actions">
          <button class="btn btn-secondary btn-large" data-slot="cancel">Close</button>
          <button class="btn btn-danger btn-large" data-slot="retry">Try again</button>
        </div>
      </div>`;
    overlay.querySelector('[data-slot="cancel"]').addEventListener("click", async () => {
      close();
      await refreshDataMode();
      navigate("account");
    });
    overlay.querySelector('[data-slot="retry"]').addEventListener("click", stepRun);
  }

  function labelFor(key) {
    const found = STEPS.find((s) => s.key === key);
    if (found) return found.label;
    return key === "local" ? "Removing your data" : key;
  }

  stepWarn();
}

function renderSignIn(root, navigate) {
  const panel = el(`
    <div class="glass-panel narrow-panel">
      <h2>Sign in to Capsule</h2>
      ${guideHtml("You do not have to sign in. If you want to, type your email address, tick the box, and tap Email me a code. Then type the numbers from the email.")}

      <div data-step="email">
        <label class="field-label" for="signin-email">Your email address</label>
        <input id="signin-email" type="text" inputmode="email" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false"
               data-slot="email" placeholder="you@example.com" />

        <div class="policy-consent">
          <label class="ack-row">
            <input type="checkbox" data-slot="accept" />
            <span>I have read and accept the <button type="button" class="btn-link" data-slot="open-policy">Privacy Policy</button> and the <button type="button" class="btn-link" data-slot="open-terms">Terms of Service</button>. I understand Capsule stores my journal entries, photos, and speech measurements, and that it does not diagnose any condition.</span>
          </label>
        </div>

        <button class="btn btn-primary btn-large space-above-sm" data-slot="send" disabled>${icon("mail")} Email me a code</button>
      </div>

      <div data-step="code" hidden>
        <p class="sub-label">We emailed a code to <span data-slot="sent-to"></span>.</p>
        <label class="field-label" for="signin-code">Enter the code</label>
        <!-- Supabase's code length is a project setting (6 to 10). The box
             takes the longest it can send: a box too short to hold the code
             makes signing in impossible, with nothing on screen to say why.
             The placeholder trails off for the same reason: six digits and a
             full stop would read as "six goes here" and leave someone with a
             longer code sure they had the wrong email. -->
        <input id="signin-code" class="code-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10" data-slot="code"
               placeholder="123456…" />
        <button class="btn btn-primary btn-large space-above" data-slot="verify">${icon("check")} Sign in</button>
        <button class="btn btn-secondary btn-large space-above-sm" data-slot="back">Use a different email</button>
      </div>

      <p class="muted space-above">Prefer not to have an account? Your journal simply stays on this device, and everything still works.</p>
    </div>
  `);
  root.appendChild(panel);

  const emailStep = panel.querySelector('[data-step="email"]');
  const codeStep = panel.querySelector('[data-step="code"]');
  const emailInput = panel.querySelector('[data-slot="email"]');
  const codeInput = panel.querySelector('[data-slot="code"]');
  const acceptBox = panel.querySelector('[data-slot="accept"]');
  const sendBtn = panel.querySelector('[data-slot="send"]');

  // No account can be created without accepting the policy first.
  acceptBox.addEventListener("change", () => {
    sendBtn.disabled = !acceptBox.checked;
  });
  panel.querySelector('[data-slot="open-policy"]').addEventListener("click", (e) => {
    e.preventDefault();
    openPrivacyPolicy();
  });
  panel.querySelector('[data-slot="open-terms"]').addEventListener("click", (e) => {
    e.preventDefault();
    openTerms();
  });

  sendBtn.addEventListener("click", async (e) => {
    const email = emailInput.value.trim().toLowerCase();
    const btn = e.currentTarget;
    if (!acceptBox.checked) {
      noteAbove(btn, "Please read and accept the Privacy Policy and Terms of Service first.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      noteAbove(btn, email ? "That doesn't look like an email address. Please check it." : "Type your email address in the box first.");
      return;
    }
    clearNoteAbove(btn);
    btn.disabled = true;
    btn.textContent = "Sending...";
    try {
      const acceptedAt = new Date().toISOString();
      await sendSignInCode(email, {
        privacy_policy_version: POLICY_VERSION,
        terms_version: TERMS_VERSION,
        legal_accepted_at: acceptedAt,
      });
      await db.setMeta("legalAccepted", {
        privacyVersion: POLICY_VERSION, termsVersion: TERMS_VERSION, at: acceptedAt, email,
      });
      panel.querySelector('[data-slot="sent-to"]').textContent = email;
      emailStep.hidden = true;
      codeStep.hidden = false;
      codeInput.focus();
    } catch (err) {
      console.error(err);
      noteAbove(btn, "Couldn't send the code. Please try again in a moment.");
    } finally {
      btn.disabled = false;
      btn.innerHTML = `${icon("mail")} Email me a code`;
    }
  });

  panel.querySelector('[data-slot="verify"]').addEventListener("click", async (e) => {
    const email = emailInput.value.trim().toLowerCase();
    const token = codeInput.value.trim();
    const btn = e.currentTarget;
    if (token.length < 6) {
      noteAbove(btn, "Please type the code from your email.");
      return;
    }
    clearNoteAbove(btn);
    btn.disabled = true;
    btn.textContent = "Checking...";
    try {
      await verifySignInCode(email, token);
      await refreshDataMode();
      toast("You're signed in.");
      navigate("journal");
    } catch (err) {
      console.error(err);
      noteAbove(btn, "That code didn't work. Check it, or tap Use a different email to get a new one.");
      btn.disabled = false;
      btn.innerHTML = `${icon("check")} Sign in`;
    }
  });

  panel.querySelector('[data-slot="back"]').addEventListener("click", () => {
    codeStep.hidden = true;
    emailStep.hidden = false;
    emailInput.focus();
  });

  appendRhythmCard(root);
  appendTourCard(root, navigate);

  // Someone signed out can still have journal entries on this device. Without
  // this, they would have no way to erase them, so offer it whenever data exists.
  localEntryCount().then((count) => {
    if (count > 0) appendLocalDangerZone(root, navigate);
  });
}
