const state = {
  data: null,
  selectedId: null,
  syncing: false,
};

const weekendList = document.getElementById("weekendList");
const hero = document.getElementById("hero");
const sessionTimeline = document.getElementById("sessionTimeline");
const predictionSection = document.getElementById("predictionSection");
const actualSection = document.getElementById("actualSection");
const supportSection = document.getElementById("supportSection");
const syncButton = document.getElementById("syncLatestButton");
const syncStatus = document.getElementById("syncStatus");
const syncLog = document.getElementById("syncLog");

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderEmptyState(target, title, description) {
  target.innerHTML = `
    <div class="empty-state">
      <strong>${escapeHtml(title)}</strong>
      <p>${escapeHtml(description)}</p>
    </div>
  `;
}

function metricValueForSession(session) {
  const summary = session.summary;
  if (!summary || !summary.leaderboard || !summary.leaderboard.length) return "No table";
  if (summary.type === "race") {
    return summary.leaderboard[0].raceTime || "Winner";
  }
  if (summary.type === "qualifying") {
    return summary.leaderboard[0].bestTime || "P1";
  }
  return summary.leaderboard[0].time || summary.leaderboard[0].scoreLabel || "P1";
}

function renderWeekendList() {
  weekendList.innerHTML = state.data.weekends
    .map((weekend) => {
      const active = weekend.id === state.selectedId ? "active" : "";
      return `
        <button class="weekend-card ${active}" data-weekend-id="${escapeHtml(weekend.id)}" type="button">
          <div class="weekend-card-row">
            <div class="weekend-round">R${escapeHtml(String(weekend.round))}</div>
            <span class="status-tag ${escapeHtml(weekend.syncStatus)}">${escapeHtml(weekend.syncStatus)}</span>
          </div>
          <div class="weekend-card-row" style="margin-top: 16px;">
            <div>
              <div class="driver-name">${escapeHtml(weekend.eventName)}</div>
              <div class="weekend-meta">${escapeHtml(weekend.circuit || weekend.country || "FIA weekend")}</div>
            </div>
          </div>
          <div class="weekend-meta" style="margin-top: 14px;">
            ${escapeHtml(weekend.raceDate || "Date pending")} · ${escapeHtml(weekend.weekendFormat)}
          </div>
        </button>
      `;
    })
    .join("");

  for (const button of weekendList.querySelectorAll("[data-weekend-id]")) {
    button.addEventListener("click", () => {
      state.selectedId = button.getAttribute("data-weekend-id");
      render();
    });
  }
}

function renderHero(weekend) {
  hero.innerHTML = `
    <div class="hero-header">
      <div>
        <p class="eyebrow">Round ${escapeHtml(String(weekend.round))} · ${escapeHtml(weekend.weekendFormat)}</p>
        <h2>${escapeHtml(weekend.eventName)}</h2>
        <p class="hero-deck">${escapeHtml(weekend.overview.deck)}</p>
        <div class="hero-metadata">
          <div class="hero-chip">${escapeHtml(weekend.country || "Country pending")}</div>
          <div class="hero-chip">${escapeHtml(weekend.circuit || "Circuit pending")}</div>
          <div class="hero-chip">${escapeHtml(weekend.raceDate || "Date pending")}</div>
          <div class="hero-chip">${escapeHtml(weekend.overview.status)}</div>
        </div>
      </div>
      <span class="status-tag ${escapeHtml(weekend.syncStatus)}">${escapeHtml(weekend.syncStatus)}</span>
    </div>
    <div class="stats-grid">
      ${weekend.overview.statBlocks
        .map(
          (stat) => `
            <div class="stat-card">
              <div class="stat-label">${escapeHtml(stat.label)}</div>
              <div class="stat-value">${escapeHtml(stat.value)}</div>
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

function renderTimeline(weekend) {
  const actualNames = new Set(weekend.sessions.filter((session) => session.isCompetitive).map((session) => session.name));
  const predictedNames = new Set(weekend.predictions.map((prediction) => prediction.sessionName));
  const order = weekend.weekendFormat === "sprint"
    ? ["Free Practice 1", "Sprint Qualifying", "Sprint", "Qualifying", "Race"]
    : ["Free Practice 1", "Free Practice 2", "Free Practice 3", "Qualifying", "Race"];

  sessionTimeline.innerHTML = order
    .map((sessionName) => {
      const complete = actualNames.has(sessionName);
      const predicted = predictedNames.has(sessionName);
      const session = weekend.sessions.find((entry) => entry.name === sessionName);
      const metric = session ? metricValueForSession(session) : "Projection pending";
      return `
        <div class="timeline-step ${complete ? "complete" : predicted ? "predicted" : ""}">
          <div class="step-name">${escapeHtml(sessionName)}</div>
          <div class="step-state">${escapeHtml(complete ? "Processed" : predicted ? "Predicted" : "Waiting for FIA output")}</div>
          <div class="step-state" style="margin-top: 12px;">${escapeHtml(metric)}</div>
        </div>
      `;
    })
    .join("");
}

function leaderboardRows(entries, mode) {
  return entries
    .map((entry, index) => {
      const width = mode === "prediction"
        ? Math.max(16, Math.round(entry.score * 100))
        : Math.max(16, 100 - index * 12);
      const metric =
        mode === "prediction"
          ? entry.scoreLabel
          : entry.bestTime || entry.time || entry.raceTime || entry.gap || `${entry.points || ""}`;
      return `
        <div class="leaderboard-row">
          <div class="leaderboard-rank">${escapeHtml(String(entry.position))}</div>
          <div class="leaderboard-driver">
            <div class="driver-name">${escapeHtml(entry.driver)}</div>
            <div class="driver-team">${escapeHtml(entry.team)}</div>
            <div class="leaderbar">
              <div class="leaderbar-fill" style="width:${width}%; background:${escapeHtml(entry.teamColor)}"></div>
            </div>
          </div>
          <div class="leaderboard-metric">${escapeHtml(metric)}</div>
        </div>
      `;
    })
    .join("");
}

function renderSummaryCards(title, description, sessions, target, options = {}) {
  if (!sessions.length) {
    renderEmptyState(target, title, description);
    return;
  }

  target.innerHTML = `
    <div class="section-heading">
      <div>
        <p class="eyebrow">${escapeHtml(options.eyebrow || "Repo View")}</p>
        <h2>${escapeHtml(title)}</h2>
      </div>
      <p>${escapeHtml(description)}</p>
    </div>
    <div class="card-grid">
      ${sessions
        .map((session) => {
          const summary = session.summary;
          if (summary.type === "support") {
            return `
              <article class="card">
                <div class="card-header">
                  <div>
                    <h3 class="card-title">${escapeHtml(session.name)}</h3>
                    <div class="card-subtitle">${escapeHtml(summary.headline)}</div>
                  </div>
                </div>
                <div class="stats-grid">
                  ${summary.stats
                    .map(
                      (stat) => `
                        <div class="stat-card">
                          <div class="stat-label">${escapeHtml(stat.label)}</div>
                          <div class="stat-value">${escapeHtml(stat.value)}</div>
                        </div>
                      `
                    )
                    .join("")}
                </div>
                ${summary.articles
                  .map(
                    (article) => `
                      <div class="support-article">
                        <strong>${escapeHtml(article.title)}</strong>
                        <span>${escapeHtml(`${article.paragraphCount} paragraphs`)}</span>
                      </div>
                    `
                  )
                  .join("")}
              </article>
            `;
          }

          return `
            <article class="card ${options.prediction ? "prediction-card" : ""}">
              <div class="card-header">
                <div>
                  <h3 class="card-title">${escapeHtml(session.name)}</h3>
                  <div class="card-subtitle">${escapeHtml(summary.headline)}</div>
                </div>
                ${session.confidenceLabel ? `<span class="status-tag live">${escapeHtml(session.confidenceLabel)}</span>` : ""}
              </div>
              <div class="stats-grid">
                ${(summary.stats || summary.statBlocks)
                  .map(
                    (stat) => `
                      <div class="stat-card">
                        <div class="stat-label">${escapeHtml(stat.label)}</div>
                        <div class="stat-value">${escapeHtml(stat.value)}</div>
                      </div>
                    `
                  )
                  .join("")}
              </div>
              <div class="leaderboard" style="margin-top: 18px;">
                ${leaderboardRows(summary.leaderboard || session.leaderboard, options.prediction ? "prediction" : "actual")}
              </div>
              <ul class="highlights">
                ${(summary.highlights || session.notes || [])
                  .map((item) => `<li>${escapeHtml(item)}</li>`)
                  .join("")}
              </ul>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderSections(weekend) {
  const predictionCards = weekend.predictions.map((prediction) => ({
    name: `${prediction.sessionName} Projection`,
    leaderboard: prediction.leaderboard,
    confidenceLabel: prediction.confidenceLabel,
    summary: {
      headline: prediction.headline,
      stats: prediction.statBlocks,
      leaderboard: prediction.leaderboard,
      highlights: prediction.notes,
    },
  }));

  renderSummaryCards(
    "Forward Projections",
    weekend.predictions.length
      ? "Generated from the completed FIA sessions currently stored in the repository."
      : "No forward projection is needed because this weekend already has the race data.",
    predictionCards,
    predictionSection,
    {
      eyebrow: "Prediction Engine",
      prediction: true,
    }
  );

  renderSummaryCards(
    "Competitive Sessions",
    "Processed FIA timing outputs, normalized for this local dashboard.",
    weekend.sessions.filter((session) => session.isCompetitive && session.summary),
    actualSection,
    {
      eyebrow: "Actual Data",
    }
  );

  renderSummaryCards(
    "Supporting Material",
    "FIA preview, communication, and transcript material collected for the selected weekend.",
    weekend.sessions.filter((session) => !session.isCompetitive && session.summary),
    supportSection,
    {
      eyebrow: "Support Files",
    }
  );
}

function render() {
  if (!state.data || !state.data.weekends.length) {
    renderEmptyState(hero, "No stored weekends", "Run the FIA sync to add a weekend into the repository.");
    sessionTimeline.innerHTML = "";
    predictionSection.innerHTML = "";
    actualSection.innerHTML = "";
    supportSection.innerHTML = "";
    weekendList.innerHTML = "";
    return;
  }

  const selected =
    state.data.weekends.find((weekend) => weekend.id === state.selectedId) ||
    state.data.weekends[state.data.weekends.length - 1];
  state.selectedId = selected.id;
  renderWeekendList();
  renderHero(selected);
  renderTimeline(selected);
  renderSections(selected);
}

async function loadSeasonData(preferredId) {
  syncStatus.textContent = "Reading repo data";
  const response = await fetch("/api/season-data");
  if (!response.ok) {
    throw new Error("Failed to load season data.");
  }
  state.data = await response.json();
  if (preferredId) {
    state.selectedId = preferredId;
  } else if (!state.selectedId && state.data.weekends.length) {
    state.selectedId = state.data.weekends[state.data.weekends.length - 1].id;
  }
  syncStatus.textContent = `Loaded ${state.data.weekendCount} stored weekend${state.data.weekendCount === 1 ? "" : "s"}`;
  render();
}

async function pullLatestWeekend() {
  if (state.syncing) return;
  state.syncing = true;
  syncButton.disabled = true;
  syncStatus.textContent = "Syncing FIA Event & Timing page";
  syncLog.classList.remove("hidden");
  syncLog.innerHTML = "<strong>Running latest FIA sync...</strong>";

  try {
    const response = await fetch("/api/sync/latest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ dryRun: false }),
    });
    const payload = await response.json();
    if (!response.ok || !payload.ok) {
      throw new Error(`${payload.error || "Sync failed"}\n${payload.stderr || payload.stdout || ""}`);
    }
    state.data = payload.data;
    state.selectedId = payload.targetWeekendId || state.selectedId;
    syncStatus.textContent = `Synced ${payload.result.target_weekend.event_name}`;
    syncLog.innerHTML = `
      <strong>Latest sync complete</strong>
      <pre>${escapeHtml(JSON.stringify(payload.result.document_counts, null, 2))}</pre>
    `;
    render();
  } catch (error) {
    syncStatus.textContent = "Sync failed";
    syncLog.innerHTML = `
      <strong>Sync failed</strong>
      <pre>${escapeHtml(error.message)}</pre>
    `;
  } finally {
    state.syncing = false;
    syncButton.disabled = false;
  }
}

syncButton.addEventListener("click", pullLatestWeekend);

loadSeasonData().catch((error) => {
  syncStatus.textContent = "Failed to read repo data";
  renderEmptyState(hero, "Unable to load season data", error.message);
});
