(() => {
  "use strict";

  const D = window.MAP_DATA;
  if (!D || !Array.isArray(D.points)) {
    document.body.innerHTML = "<p>Не удалось загрузить map-data.js.</p>";
    return;
  }

  const P = D.points;
  const EID = 0, DAY = 1, VIEWS = 2, FORWARDS = 3;
  const GX = 4, GY = 5, LX = 6, LY = 7, TOPIC = 8, URL = 9, TEXT = 10;
  const canvas = document.getElementById("map-canvas");
  const wrap = document.getElementById("map-wrap");
  const ctx = canvas.getContext("2d", { alpha: false });
  const expertSelect = document.getElementById("expert-select");
  const slider = document.getElementById("date-slider");
  const dateOutput = document.getElementById("date-output");
  const playTimeline = document.getElementById("play-timeline");
  const visibleCount = document.getElementById("visible-count");
  const legend = document.getElementById("legend");
  const rankingList = document.getElementById("ranking-list");

  const nf = new Intl.NumberFormat("ru-RU");
  const dateFmt = new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC"
  });
  const dayMs = 86400000;
  const formatDay = day => dateFmt.format(new Date(day * dayMs));
  const colors = D.rubrics.map((_, i) => {
    const hue = Math.round((i * 137.508 + 8) % 360);
    return `hsl(${hue} 74% 57%)`;
  });
  function colorFor(rubric) {
    if (state.expert && D.expertColors) {
      const palette = D.expertColors[String(state.expert)];
      if (palette && palette[String(rubric)]) {
        return palette[String(rubric)];
      }
    }
    return colors[rubric];
  }

  const expertName = new Map(D.experts.map(row => [row[0], row[1]]));
  const expertStats = new Map(D.experts.map(row => [row[0], row]));
  const topicInfo = D.topics.map(row => ({
    expert: row[0], local: row[1], rubric: row[2],
    label: row[3], note: row[4]
  }));
  const byExpert = new Map();
  const expertDayRange = new Map();
  for (let i = 0; i < P.length; i++) {
    const eid = P[i][EID];
    if (!byExpert.has(eid)) byExpert.set(eid, []);
    byExpert.get(eid).push(i);
    const range = expertDayRange.get(eid);
    if (!range) {
      expertDayRange.set(eid, [P[i][DAY], P[i][DAY]]);
    } else {
      if (P[i][DAY] < range[0]) range[0] = P[i][DAY];
      if (P[i][DAY] > range[1]) range[1] = P[i][DAY];
    }
  }
  const allIndices = Array.from({ length: P.length }, (_, i) => i);

  const state = {
    expert: 0,
    endDay: D.maxDay,
    sizeMode: "views",
    ranking: "views",
    view: null,
    filtered: [],
    visible: [],
    selected: -1,
    dragging: false,
    dragMoved: false,
    dragX: 0,
    dragY: 0,
    rankingTimer: 0,
    frame: 0,
    animationFrame: 0,
    animationStarted: 0,
    animationLastPaint: 0
  };

  expertSelect.innerHTML =
    `<option value="0">Все эксперты · ${nf.format(P.length)}</option>` +
    D.experts.map(row =>
      `<option value="${row[0]}">${row[3]}. ${escapeHtml(row[1])} · ${nf.format(row[2])}</option>`
    ).join("");
  slider.min = D.minDay;
  slider.max = D.maxDay;
  slider.value = D.maxDay;
  dateOutput.textContent = formatDay(D.maxDay);
  document.getElementById("summary").textContent =
    `${nf.format(P.length)} публикаций · ${D.experts.length} эксперт · ` +
    `${D.topics.length} локальных тем · ${D.rubrics.length} унифицированных рубрик`;

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function candidates() {
    return state.expert ? (byExpert.get(state.expert) || []) : allIndices;
  }

  function activeDayRange() {
    return state.expert
      ? expertDayRange.get(state.expert)
      : [D.minDay, D.maxDay];
  }

  function stopTimeline() {
    if (state.animationFrame) {
      cancelAnimationFrame(state.animationFrame);
      state.animationFrame = 0;
    }
    state.animationStarted = 0;
    state.animationLastPaint = 0;
    playTimeline.textContent = "▶ 30 секунд";
    playTimeline.setAttribute("aria-pressed", "false");
  }

  function configureTimeline(showAll = true) {
    stopTimeline();
    const [minimum, maximum] = activeDayRange();
    slider.min = minimum;
    slider.max = maximum;
    if (showAll) {
      slider.value = maximum;
      state.endDay = maximum;
    } else {
      const current = Math.max(minimum, Math.min(maximum, Number(slider.value)));
      slider.value = current;
      state.endDay = current;
    }
    dateOutput.textContent = formatDay(state.endDay);
  }

  function runTimeline(timestamp) {
    if (!state.animationStarted) state.animationStarted = timestamp;
    const [minimum, maximum] = activeDayRange();
    const progress = Math.min(1, (timestamp - state.animationStarted) / 30000);
    const day = Math.round(minimum + (maximum - minimum) * progress);
    if (
      timestamp - state.animationLastPaint >= 120 ||
      progress >= 1
    ) {
      state.animationLastPaint = timestamp;
      slider.value = day;
      state.endDay = day;
      dateOutput.textContent = formatDay(day);
      scheduleDraw();
    }
    if (progress < 1) {
      state.animationFrame = requestAnimationFrame(runTimeline);
    } else {
      stopTimeline();
    }
  }

  function pointXY(point) {
    return state.expert ? [point[LX], point[LY]] : [point[GX], point[GY]];
  }

  function resetView() {
    const ids = candidates();
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    for (const index of ids) {
      const [x, y] = pointXY(P[index]);
      if (x < xmin) xmin = x;
      if (x > xmax) xmax = x;
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
    }
    if (!Number.isFinite(xmin)) return;
    const dx = Math.max(1e-6, xmax - xmin);
    const dy = Math.max(1e-6, ymax - ymin);
    state.view = {
      xmin: xmin - dx * .055, xmax: xmax + dx * .055,
      ymin: ymin - dy * .055, ymax: ymax + dy * .055
    };
    scheduleDraw();
  }

  function resizeCanvas() {
    const rect = wrap.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
    }
    return { width, height, dpr };
  }

  function transform(width, height) {
    const v = state.view;
    const pad = 22 * Math.min(2, window.devicePixelRatio || 1);
    const sx = (width - 2 * pad) / Math.max(1e-9, v.xmax - v.xmin);
    const sy = (height - 2 * pad) / Math.max(1e-9, v.ymax - v.ymin);
    return {
      x: value => pad + (value - v.xmin) * sx,
      y: value => height - pad - (value - v.ymin) * sy,
      sx, sy, pad
    };
  }

  function radius(point, dpr) {
    const raw = state.sizeMode === "views" ? point[VIEWS] : point[FORWARDS];
    const logged = Math.log1p(raw);
    if (state.expert) {
      const stats = expertStats.get(point[EID]);
      const low = state.sizeMode === "views" ? stats[4] : stats[7];
      const middle = state.sizeMode === "views" ? stats[5] : stats[8];
      const high = state.sizeMode === "views" ? stats[6] : stats[9];
      const density = Math.max(
        0,
        Math.min(1, (Math.log10(Math.max(100, stats[2])) - 3.15) / 1.15)
      );
      const minSize = 2.8 - 1.0 * density;
      const midSize = 6.0 - 2.4 * density;
      const maxSize = 13.5 - 3.5 * density;
      let size;
      if (state.sizeMode === "forwards" && raw === 0) {
        size = minSize;
      } else if (middle <= low || high <= middle) {
        size = raw > 0 ? midSize : minSize;
      } else if (logged <= middle) {
        const lower = Math.max(0, Math.min(1, (logged - low) / (middle - low)));
        size = minSize + (midSize - minSize) * Math.pow(lower, .82);
      } else {
        const upper = Math.max(0, Math.min(1, (logged - middle) / (high - middle)));
        size = midSize + (maxSize - midSize) * Math.pow(upper, .68);
      }
      return size * dpr;
    }
    const denominator = state.sizeMode === "views" ? 15 : 10;
    const normalized = Math.min(1, logged / denominator);
    return (1.2 + 6.0 * Math.pow(normalized, .72)) * dpr;
  }

  function scheduleDraw() {
    if (state.frame) cancelAnimationFrame(state.frame);
    state.frame = requestAnimationFrame(draw);
  }

  function draw() {
    state.frame = 0;
    if (!state.view) return;
    const { width, height, dpr } = resizeCanvas();
    const t = transform(width, height);
    ctx.fillStyle = "#07111f";
    ctx.fillRect(0, 0, width, height);

    const buckets = Array.from({ length: D.rubrics.length }, () => []);
    const counts = new Uint32Array(D.rubrics.length);
    const sumX = new Float64Array(D.rubrics.length);
    const sumY = new Float64Array(D.rubrics.length);
    const visible = [];
    const filtered = [];

    for (const index of candidates()) {
      const point = P[index];
      if (point[DAY] > state.endDay) continue;
      filtered.push(index);
      const [x, y] = pointXY(point);
      if (x < state.view.xmin || x > state.view.xmax ||
          y < state.view.ymin || y > state.view.ymax) continue;
      const topic = topicInfo[point[TOPIC]];
      buckets[topic.rubric].push(index);
      counts[topic.rubric]++;
      sumX[topic.rubric] += x;
      sumY[topic.rubric] += y;
      visible.push(index);
    }
    state.filtered = filtered;
    state.visible = visible;

    ctx.globalAlpha = .74;
    for (let rubric = 0; rubric < buckets.length; rubric++) {
      if (!buckets[rubric].length) continue;
      ctx.fillStyle = colorFor(rubric);
      for (const index of buckets[rubric]) {
        const point = P[index];
        const [x, y] = pointXY(point);
        const px = t.x(x), py = t.y(y);
        const r = radius(point, dpr);
        if (r < 2.4 * dpr) {
          ctx.fillRect(px - r / 2, py - r / 2, r, r);
        } else {
          ctx.beginPath();
          ctx.arc(px, py, r / 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;

    if (state.selected >= 0 && visible.includes(state.selected)) {
      const point = P[state.selected];
      const [x, y] = pointXY(point);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.arc(t.x(x), t.y(y), radius(point, dpr) / 2 + 3 * dpr, 0, Math.PI * 2);
      ctx.stroke();
    }

    drawLabels(ctx, t, counts, sumX, sumY, dpr, width, height);
    updateLegend(counts);
    visibleCount.textContent =
      `${nf.format(filtered.length)} публикаций в срезе · ` +
      `${nf.format(visible.length)} на экране`;
    window.clearTimeout(state.rankingTimer);
    state.rankingTimer = window.setTimeout(updateRanking, 120);
  }

  function drawLabels(context, t, counts, sumX, sumY, dpr, width, height) {
    const order = Array.from({ length: counts.length }, (_, i) => i)
      .filter(i => counts[i] > 0)
      .sort((a, b) => counts[b] - counts[a])
      .slice(0, state.expert ? 18 : 14);
    context.font = `${11 * dpr}px Segoe UI, Arial`;
    context.textBaseline = "middle";
    for (const rubric of order) {
      const label = D.rubrics[rubric];
      const short = label.length > 34 ? label.slice(0, 32) + "…" : label;
      const x = t.x(sumX[rubric] / counts[rubric]);
      const y = t.y(sumY[rubric] / counts[rubric]);
      const textWidth = context.measureText(short).width;
      const boxW = textWidth + 10 * dpr;
      const boxH = 20 * dpr;
      const bx = Math.max(2 * dpr, Math.min(width - boxW - 2 * dpr, x - boxW / 2));
      const by = Math.max(2 * dpr, Math.min(height - boxH - 2 * dpr, y - boxH / 2));
      context.fillStyle = "rgba(7,17,31,.88)";
      context.strokeStyle = colorFor(rubric);
      context.lineWidth = 1.2 * dpr;
      context.beginPath();
      context.roundRect(bx, by, boxW, boxH, 4 * dpr);
      context.fill();
      context.stroke();
      context.fillStyle = "#f5f8fc";
      context.fillText(short, bx + 5 * dpr, by + boxH / 2);
    }
  }

  function updateLegend(counts) {
    const order = Array.from({ length: counts.length }, (_, i) => i)
      .filter(i => counts[i] > 0)
      .sort((a, b) => counts[b] - counts[a]);
    legend.innerHTML = order.map(i =>
      `<div class="legend-row">
        <span class="swatch" style="background:${colorFor(i)}"></span>
        <span class="legend-label">${escapeHtml(D.rubrics[i])}</span>
        <span class="legend-count">${nf.format(counts[i])}</span>
      </div>`
    ).join("");
  }

  function updateRanking() {
    const field = state.ranking === "views" ? VIEWS : FORWARDS;
    const top = state.filtered.slice().sort((a, b) => P[b][field] - P[a][field]).slice(0, 15);
    rankingList.innerHTML = top.map(index => {
      const point = P[index];
      const metric = state.ranking === "views"
        ? `${nf.format(point[VIEWS])} просмотров`
        : `${nf.format(point[FORWARDS])} репостов`;
      return `<li data-index="${index}">
        <div class="rank-title">${escapeHtml(point[TEXT])}</div>
        <div class="rank-meta">${escapeHtml(expertName.get(point[EID]))} · ${formatDay(point[DAY])} · ${metric}</div>
      </li>`;
    }).join("");
  }

  function showDetail(index) {
    state.selected = index;
    const point = P[index];
    const topic = topicInfo[point[TOPIC]];
    document.getElementById("detail-empty").hidden = true;
    document.getElementById("detail-content").hidden = false;
    document.getElementById("detail-text").textContent = point[TEXT];
    document.getElementById("detail-author").textContent =
      `${expertName.get(point[EID])} · ${formatDay(point[DAY])}`;
    document.getElementById("detail-rubric").textContent = D.rubrics[topic.rubric];
    document.getElementById("detail-topic").textContent =
      `${topic.label}. ${topic.note}`;
    document.getElementById("detail-metrics").textContent =
      `${nf.format(point[VIEWS])} просмотров · ${nf.format(point[FORWARDS])} репостов`;
    const fullUrl = `https://t.me/${point[URL]}`;
    const link = document.getElementById("detail-link");
    const detailUrl = document.getElementById("detail-url");
    link.href = fullUrl;
    detailUrl.value = fullUrl;
    document.getElementById("copy-link").textContent = "Копировать";
    document.getElementById("copy-status").textContent = "";
    scheduleDraw();
  }

  async function copyDetailUrl() {
    const detailUrl = document.getElementById("detail-url");
    const copyButton = document.getElementById("copy-link");
    const copyStatus = document.getElementById("copy-status");
    const value = detailUrl.value;
    if (!value) return;

    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch (_) {
      copied = false;
    }

    if (!copied) {
      detailUrl.focus();
      detailUrl.select();
      try {
        copied = document.execCommand("copy");
      } catch (_) {
        copied = false;
      }
    }

    copyButton.textContent = copied ? "Скопировано" : "Копировать";
    copyStatus.textContent = copied
      ? "Ссылка скопирована."
      : "Ссылка выделена — нажмите Ctrl+C.";
  }

  function nearestPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const dpr = canvas.width / rect.width;
    const mx = (clientX - rect.left) * dpr;
    const my = (clientY - rect.top) * dpr;
    const t = transform(canvas.width, canvas.height);
    let best = -1, bestDistance = 10 * dpr;
    for (const index of state.visible) {
      const point = P[index];
      const [x, y] = pointXY(point);
      const dx = t.x(x) - mx, dy = t.y(y) - my;
      const distance = Math.hypot(dx, dy);
      const limit = Math.max(5 * dpr, radius(point, dpr) / 2 + 2 * dpr);
      if (distance <= limit && distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
    return best;
  }

  expertSelect.addEventListener("change", () => {
    state.expert = Number(expertSelect.value);
    state.selected = -1;
    configureTimeline(true);
    resetView();
  });
  slider.addEventListener("input", () => {
    stopTimeline();
    state.endDay = Number(slider.value);
    dateOutput.textContent = formatDay(state.endDay);
    scheduleDraw();
  });
  document.querySelectorAll('input[name="size-mode"]').forEach(input => {
    input.addEventListener("change", () => {
      state.sizeMode = input.value;
      scheduleDraw();
    });
  });
  document.querySelectorAll("[data-ranking]").forEach(button => {
    button.addEventListener("click", () => {
      state.ranking = button.dataset.ranking;
      document.querySelectorAll("[data-ranking]").forEach(item =>
        item.setAttribute("aria-pressed", String(item === button))
      );
      updateRanking();
    });
  });
  rankingList.addEventListener("click", event => {
    const item = event.target.closest("li[data-index]");
    if (item) showDetail(Number(item.dataset.index));
  });
  document.getElementById("copy-link").addEventListener("click", copyDetailUrl);
  document.getElementById("detail-url").addEventListener("click", event => {
    event.currentTarget.select();
  });
  document.getElementById("reset-view").addEventListener("click", resetView);
  playTimeline.addEventListener("click", () => {
    if (state.animationFrame) {
      stopTimeline();
      return;
    }
    const [minimum] = activeDayRange();
    slider.value = minimum;
    state.endDay = minimum;
    dateOutput.textContent = formatDay(minimum);
    playTimeline.textContent = "⏸ Остановить";
    playTimeline.setAttribute("aria-pressed", "true");
    state.animationStarted = 0;
    state.animationLastPaint = 0;
    scheduleDraw();
    state.animationFrame = requestAnimationFrame(runTimeline);
  });

  canvas.addEventListener("mousedown", event => {
    state.dragging = true;
    state.dragMoved = false;
    state.dragX = event.clientX;
    state.dragY = event.clientY;
    canvas.classList.add("dragging");
  });
  window.addEventListener("mousemove", event => {
    if (!state.dragging) return;
    const dx = event.clientX - state.dragX;
    const dy = event.clientY - state.dragY;
    if (Math.abs(dx) + Math.abs(dy) > 3) state.dragMoved = true;
    const rect = canvas.getBoundingClientRect();
    const width = state.view.xmax - state.view.xmin;
    const height = state.view.ymax - state.view.ymin;
    const shiftX = -dx / rect.width * width;
    const shiftY = dy / rect.height * height;
    state.view.xmin += shiftX; state.view.xmax += shiftX;
    state.view.ymin += shiftY; state.view.ymax += shiftY;
    state.dragX = event.clientX;
    state.dragY = event.clientY;
    scheduleDraw();
  });
  window.addEventListener("mouseup", event => {
    if (!state.dragging) return;
    state.dragging = false;
    canvas.classList.remove("dragging");
    if (!state.dragMoved) {
      const found = nearestPoint(event.clientX, event.clientY);
      if (found >= 0) showDetail(found);
    }
  });
  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const fx = (event.clientX - rect.left) / rect.width;
    const fy = 1 - (event.clientY - rect.top) / rect.height;
    const cx = state.view.xmin + fx * (state.view.xmax - state.view.xmin);
    const cy = state.view.ymin + fy * (state.view.ymax - state.view.ymin);
    const factor = event.deltaY > 0 ? 1.18 : .84;
    const w = (state.view.xmax - state.view.xmin) * factor;
    const h = (state.view.ymax - state.view.ymin) * factor;
    state.view.xmin = cx - fx * w;
    state.view.xmax = state.view.xmin + w;
    state.view.ymin = cy - fy * h;
    state.view.ymax = state.view.ymin + h;
    scheduleDraw();
  }, { passive: false });
  new ResizeObserver(scheduleDraw).observe(wrap);

  resetView();
})();
