"use strict";

const statuses = new Map([
  ["available", { path: "M17 10 A7 7 0 0 1 3 10 A7 7 0 0 1 17 10 Z", label: "空きあり" }],
  ["low", { path: "M10 3.5 L17.5 16.5 H2.5 Z", label: "残りわずか" }],
  ["sold-out", { path: "M5 5 L15 15 M15 5 L5 15", label: "完売" }],
]);

const byId = (id) => document.getElementById(id);
const collator = new Intl.Collator("ja", { numeric: true });

function hasText(value) {
  return typeof value === "string" && value.trim() !== "";
}

function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function compareText(left, right) {
  const order = collator.compare(left, right);
  if (order !== 0 || left === right) return order;
  return left < right ? -1 : 1;
}

function compareSessions(left, right) {
  return compareText(left.date, right.date)
    || compareText(left.venue, right.venue)
    || compareText(left.id, right.id);
}

function compareItemSlots(left, right) {
  return compareSessions(left.session, right.session)
    || compareText(left.timeslot.part, right.timeslot.part)
    || compareText(left.timeslot.time, right.timeslot.time)
    || compareText(left.timeslotId, right.timeslotId)
    || compareText(left.type, right.type);
}

function formatDate(date) {
  return date.replaceAll("-", ".");
}

function prepareEvent(event) {
  let ignored = 0;
  let unknown = 0;

  function records(value) {
    if (Array.isArray(value)) return value;
    ignored += 1;
    return [];
  }

  function indexRecords(value, isValid) {
    const index = new Map();
    for (const record of records(value)) {
      if (!hasText(record?.id) || index.has(record.id) || !isValid(record)) {
        ignored += 1;
        continue;
      }
      index.set(record.id, record);
    }
    return index;
  }

  const sessions = indexRecords(event.sessions, (session) =>
    isDate(session.date) && (session.venue === "" || hasText(session.venue)),
  );
  const timeslots = indexRecords(event.timeslots, (slot) => hasText(slot.part) && hasText(slot.time));
  const itemKeys = new Set();
  const itemsById = indexRecords(event.items, (item) => {
    const validType = item.type === "" || hasText(item.type);
    if (!sessions.has(item.sessionId) || !timeslots.has(item.timeslotId) ||
        !validType || !hasText(item.member)) return false;

    const key = JSON.stringify([item.sessionId, item.timeslotId, item.type, item.member]);
    if (itemKeys.has(key)) return false;
    itemKeys.add(key);
    return true;
  });

  const members = new Set(Array.from(itemsById.values(), (item) => item.member));
  const memberRanks = new Map(Array.from(members, (member, index) => [member, index]));
  const items = Array.from(itemsById.values(), (item) => ({
    ...item,
    session: sessions.get(item.sessionId),
    timeslot: timeslots.get(item.timeslotId),
  })).sort((left, right) =>
    memberRanks.get(left.member) - memberRanks.get(right.member) || compareItemSlots(left, right),
  );

  const rounds = Array.from(indexRecords(event.rounds, (round) => hasText(round.name)).values(), (round) => {
    const states = new Map();
    for (const entry of records(round.items)) {
      if (!itemsById.has(entry?.itemId) || states.has(entry.itemId)) {
        ignored += 1;
        continue;
      }

      const status = entry.status;
      if (status !== "excluded" && !statuses.has(status)) unknown += 1;
      states.set(entry.itemId, status);
    }
    return { name: round.name, states };
  });

  return { name: event.name, items, rounds, ignored, unknown };
}

function textElement(tag, value, className = "") {
  const element = document.createElement(tag);
  element.textContent = value;
  element.className = className;
  return element;
}

function statusSymbol(key) {
  const namespace = "http://www.w3.org/2000/svg";
  const symbol = document.createElementNS(namespace, "svg");
  symbol.setAttribute("viewBox", "0 0 20 20");
  symbol.classList.add("status", `status-${key}`);
  symbol.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", statuses.get(key).path);
  symbol.append(path);
  return symbol;
}

function renderLegend(legend) {
  for (const [key, status] of statuses) {
    const entry = document.createElement("li");
    entry.append(statusSymbol(key), status.label);
    legend.append(entry);
  }
}

function renderHeaders(table, items, prefix) {
  const levels = [
    { name: "member", key: (item) => item.member, label: (item) => item.member },
    {
      name: "session",
      key: (item) => item.sessionId,
      label: (item) => formatDate(item.session.date),
      detail: (item) => item.session.venue,
    },
    {
      name: "part",
      key: (item) => item.id,
      label: (item) => item.timeslot.part,
      detail: (item) => item.type,
    },
  ];
  const head = table.createTHead();
  const rows = levels.map(({ name }) => {
    const row = head.insertRow();
    row.className = `${name}-heading`;
    return row;
  });
  const corner = textElement("th", "", "round-column");
  corner.scope = "col";
  corner.rowSpan = levels.length;
  rows[0].append(corner);

  const columnHeaders = items.map(() => []);
  function addGroups(levelIndex, start, end) {
    const level = levels[levelIndex];
    for (let first = start; first < end;) {
      const item = items[first];
      const key = level.key(item);
      let next = first + 1;
      while (next < end && level.key(items[next]) === key) next += 1;

      const header = document.createElement("th");
      header.id = `${prefix}-heading-${level.name}-${first}`;
      header.colSpan = next - first;
      const label = textElement("span", level.label(item), level.name === "part" ? "" : "group-label");
      const detail = level.detail?.(item);
      if (detail) label.append(textElement("span", detail, "secondary"));
      header.append(label);
      if (items[next]?.member !== item.member) header.classList.add("member-end");
      rows[levelIndex].append(header);

      for (let column = first; column < next; column += 1) columnHeaders[column].push(header.id);
      if (levelIndex + 1 < levels.length) {
        addGroups(levelIndex + 1, first, next);
      } else {
        header.scope = "col";
      }
      first = next;
    }
  }

  // Each subgroup stays within its parent, even when the next parent has the same labels.
  addGroups(0, 0, items.length);
  return columnHeaders.map((ids) => ids.join(" "));
}

function renderMatrix(event, items, prefix) {
  const table = document.createElement("table");
  table.className = "matrix";
  table.style.setProperty("--slot-count", items.length);
  table.setAttribute("aria-label", `${event.name}の販売状況`);
  const columnHeaders = renderHeaders(table, items, prefix);
  const body = table.createTBody();

  for (const [index, round] of event.rounds.entries()) {
    const row = body.insertRow();
    const label = textElement("th", round.name, "round-column");
    label.scope = "row";
    label.id = `${prefix}-round-${index}`;
    row.append(label);

    for (const [column, item] of items.entries()) {
      const cell = row.insertCell();
      const key = round.states.get(item.id);
      const status = statuses.get(key);
      cell.headers = `${label.id} ${columnHeaders[column]}`;
      cell.setAttribute("aria-label", status?.label ?? "対象外・記録なし");
      if (items[column + 1]?.member !== item.member) cell.classList.add("member-end");
      if (status) {
        cell.title = status.label;
        cell.append(statusSymbol(key));
      }
    }
  }

  const parts = table.tHead.querySelector(".part-heading");
  let highlighted = -1;

  function highlightColumn(column) {
    if (column === highlighted) return;
    for (const index of [highlighted, column]) {
      if (index < 0) continue;
      const active = index === column;
      parts.cells[index].classList.toggle("highlighted", active);
      for (const row of body.rows) {
        // The first body cell holds the round label.
        row.cells[index + 1].classList.toggle("highlighted", active);
      }
    }
    highlighted = column;
  }

  table.addEventListener("mouseover", (event) => {
    const cell = event.target.closest("td, th");
    if (cell?.parentElement === parts) highlightColumn(cell.cellIndex);
    else highlightColumn(cell?.tagName === "TD" ? cell.cellIndex - 1 : -1);
  });
  table.addEventListener("mouseleave", () => highlightColumn(-1));

  return table;
}

function sessionChoices(items) {
  const sessions = new Map(items.map((item) => [item.sessionId, item.session]));
  const choices = [...sessions.values()].sort(compareSessions)
    .map((session) => {
      const date = formatDate(session.date);
      return [session.id, session.venue ? `${date} ${session.venue}` : date];
    });
  const occurrences = new Map();
  for (const [, label] of choices) occurrences.set(label, (occurrences.get(label) ?? 0) + 1);
  return choices.map(([id, label]) => [id, occurrences.get(label) > 1 ? `${label}（${id}）` : label]);
}

function fillOptions(container, choices) {
  for (const [value, label] of choices) {
    const option = document.createElement("label");
    option.className = "filter-option";
    const checkbox = document.createElement("input");
    checkbox.className = "visually-hidden";
    checkbox.type = "checkbox";
    checkbox.value = value;
    option.append(checkbox, textElement("span", label, "chip"));
    container.append(option);
  }
}

function showMessage(element, text) {
  element.textContent = text;
  element.hidden = text === "";
}

function showLastUpdated(value) {
  if (typeof value !== "string") return;
  const timestamp = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!timestamp || !isDate(timestamp[1])) return;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return;
  const formatted = new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Tokyo",
  }).format(date);
  const time = textElement("time", `${formatted} JST`);
  time.dateTime = value;
  byId("last-updated").replaceChildren(time);
}

function startCountdown(element, schedule) {
  if (!Array.isArray(schedule?.rounds) || !schedule.rounds.length) return;

  const phases = [];
  for (const [index, round] of schedule.rounds.entries()) {
    phases.push(
      [index ? "次回受付開始まで" : "申込受付開始まで", Date.parse(round?.start), "waiting"],
      ["申込受付終了まで", Date.parse(round?.end), "active"],
      ["抽選結果発表まで", Date.parse(round?.result), "active"],
    );
  }
  phases.push(
    ["決済方法選択開始まで", Date.parse(schedule.paymentStart), "waiting"],
    ["決済選択締切まで", Date.parse(schedule.paymentEnd), "payment"],
  );
  if (phases.some(([, end], i) => !Number.isFinite(end) || (i && end < phases[i - 1][1]))) return;

  let timer;
  function update() {
    clearTimeout(timer);
    const now = Date.now();
    const phase = phases.find(([, end]) => end > now);
    if (!phase) {
      element.dataset.state = "closed";
      element.textContent = "受付終了";
      element.removeAttribute("title");
      document.removeEventListener("visibilitychange", update);
      return;
    }

    const [label, end, state] = phase;
    const seconds = Math.ceil((end - now) / 1000);
    const days = Math.floor(seconds / 86400);
    const clock = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
      .map((value) => String(value).padStart(2, "0")).join(":");
    element.textContent = label + " " + (days ? days + "日 " : "") + clock;
    if (element.dataset.deadline !== String(end)) {
      element.dataset.state = state;
      element.dataset.deadline = String(end);
      element.title = new Date(end).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) + " JST";
    }
    if (!document.hidden) timer = setTimeout(update, (end - now) % 1000 || 1000);
  }

  element.hidden = false;
  document.addEventListener("visibilitychange", update);
  update();
}

function createEventCard(event, prefix) {
  const card = byId("event-template").content.firstElementChild.cloneNode(true);
  const find = (selector) => card.querySelector(selector);
  const heading = find(".event-name");
  const filters = find(".filters");
  const filterToggle = find(".filter-toggle");
  const matrixScroll = find(".matrix-scroll");
  const message = find(".event-message");
  const memberNames = [...new Set(event.items.map((item) => item.member))];
  const choiceGroups = [
    [find(".member-options .filter-row"), memberNames.map((member) => [member, member])],
    [find(".session-options .filter-row"), sessionChoices(event.items)],
  ];

  heading.id = `${prefix}-title`;
  heading.textContent = event.name;
  card.setAttribute("aria-labelledby", heading.id);
  filters.id = `${prefix}-filters`;
  filterToggle.setAttribute("aria-controls", filters.id);
  matrixScroll.setAttribute("aria-label", `${event.name}の販売状況`);

  const notices = [];
  if (event.ignored) notices.push(`欠落や重複、無効な参照があるデータを${event.ignored}件除外しました。`);
  if (event.unknown) notices.push(`不明な販売状況${event.unknown}件は空欄で表示します。`);
  showMessage(find(".data-notice"), notices.join(""));

  function applyFilters() {
    const selections = choiceGroups.map(([row]) =>
      new Set(Array.from(row.querySelectorAll("input:checked"), (input) => input.value)),
    );
    const [members, sessions] = selections;
    const activeCount = selections.filter((values) => values.size > 0).length;
    filterToggle.textContent = activeCount ? `絞り込み（${activeCount}）` : "絞り込み";

    const items = event.items.filter((item) =>
      (members.size === 0 || members.has(item.member)) &&
      (sessions.size === 0 || sessions.has(item.sessionId)),
    );

    let emptyMessage = "";
    if (event.items.length === 0) {
      emptyMessage = "表示できる販売枠がありません。";
    } else if (items.length === 0) {
      emptyMessage = "条件に一致する販売枠がありません。";
    } else if (event.rounds.length === 0) {
      emptyMessage = "記録がありません。";
    }

    showMessage(message, emptyMessage);
    matrixScroll.hidden = Boolean(emptyMessage);
    if (emptyMessage) {
      matrixScroll.replaceChildren();
    } else {
      matrixScroll.replaceChildren(renderMatrix(event, items, prefix));
      matrixScroll.scrollTo(0, 0);
    }
  }

  for (const [row, choices] of choiceGroups) {
    fillOptions(row, choices);
  }

  filters.addEventListener("change", applyFilters);
  filterToggle.addEventListener("click", () => {
    const expanded = filterToggle.getAttribute("aria-expanded") === "true";
    filterToggle.setAttribute("aria-expanded", String(!expanded));
  });

  // Draw the matrix only when this card is first opened.
  function initializeMatrix() {
    if (!card.open) return;
    card.removeEventListener("toggle", initializeMatrix);
    applyFilters();
  }
  card.addEventListener("toggle", initializeMatrix);
  return card;
}

async function loadEvents() {
  const loadMessage = byId("load-message");
  let data;
  try {
    const response = await fetch("./data.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
    if (!Array.isArray(data?.events)) throw new Error("events 配列が見つかりません");
  } catch (error) {
    showMessage(loadMessage, "販売状況を読み込めませんでした。");
    console.error("data.json の読み込みに失敗しました:", error);
    return;
  }

  showLastUpdated(data.updatedAt);
  const cards = document.createDocumentFragment();
  const ids = new Set();
  let ignoredEvents = 0;
  for (const event of data.events) {
    if (!hasText(event?.id) || !hasText(event.name) || ids.has(event.id)) {
      ignoredEvents += 1;
      continue;
    }
    ids.add(event.id);
    const card = createEventCard(prepareEvent(event), `event-${ids.size}`);
    startCountdown(card.querySelector(".countdown"), event.schedule);
    card.open = ids.size === 1;
    cards.append(card);
  }

  showMessage(byId("load-notice"), ignoredEvents ? `無効または重複したイベントを${ignoredEvents}件除外しました。` : "");
  showMessage(loadMessage, ids.size === 0 ? "表示できるイベントがありません。" : "");
  byId("events").append(cards);
}

renderLegend(byId("legend"));
loadEvents();
