(() => {
  const loginPanel = document.getElementById("login-panel");
  const dashboard = document.getElementById("dashboard");
  const logout = document.getElementById("logout");
  const exportCsvBtn = document.getElementById("export-csv-btn");
  const clearOfflineBtn = document.getElementById("clear-offline-btn");

  const guidePublicUrl = document.getElementById("guide-public-url");
  const guideDealsUrl = document.getElementById("guide-deals-url");
  const guideAdminUrl = document.getElementById("guide-admin-url");
  const copyQrLinkBtn = document.getElementById("copy-qr-link-btn");
  const liveWallBadge = document.getElementById("live-wall-badge");

  const list = document.getElementById("session-list");
  const multiGrid = document.getElementById("multi-cam-grid");
  const activityFeed = document.getElementById("activity-feed");

  const videoFrameBox = document.getElementById("video-frame-box");
  const frame = document.getElementById("live-frame");
  const placeholder = document.getElementById("frame-placeholder");
  const selected = document.getElementById("selected-session");
  const fullscreenBtn = document.getElementById("fullscreen-btn");
  const snapshotBtn = document.getElementById("snapshot-btn");
  const recordBtn = document.getElementById("record-btn");
  const recIndicator = document.getElementById("rec-indicator");
  const fpsHud = document.getElementById("fps-hud");

  const telIssue = document.getElementById("tel-issue");
  const telLabel = document.getElementById("tel-label");
  const telPage = document.getElementById("tel-page");
  const telVoucher = document.getElementById("tel-voucher");
  const telRes = document.getElementById("tel-res");
  const telFrames = document.getElementById("tel-frames");

  const mediaGallery = document.getElementById("media-gallery");
  const galleryEmpty = document.getElementById("gallery-empty");

  let socket = null;
  let watching = null;
  let allSessions = [];
  let lastSocketFrameMs = 0;
  let httpPollTimer = null;
  const latestState = new Map();

  let isRecording = false;
  let mediaRecorder = null;
  let recordedChunks = [];
  let recordTimer = null;
  let recordSeconds = 0;
  const recCanvas = document.createElement("canvas");
  const recCtx = recCanvas.getContext("2d");

  async function api(url, options = {}) {
    const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  function toImageUrl(payload) {
    if (!payload) return null;
    if (typeof payload === "string") {
      return payload.startsWith("data:image/") ? payload : `data:image/jpeg;base64,${payload}`;
    }
    if (payload instanceof Blob) {
      return URL.createObjectURL(payload);
    }
    if (payload instanceof ArrayBuffer) {
      return URL.createObjectURL(new Blob([new Uint8Array(payload)], { type: "image/jpeg" }));
    }
    if (ArrayBuffer.isView(payload)) {
      return URL.createObjectURL(new Blob([payload], { type: "image/jpeg" }));
    }
    if (payload && Array.isArray(payload.data)) {
      return URL.createObjectURL(new Blob([new Uint8Array(payload.data)], { type: "image/jpeg" }));
    }
    return null;
  }

  function renderFrameToSpotlight(meta, imageUrl) {
    if (!imageUrl) return;
    frame.src = imageUrl;
    frame.style.display = "block";
    placeholder.style.display = "none";
    fullscreenBtn.disabled = false;
    snapshotBtn.disabled = false;
    recordBtn.disabled = false;

    const latencyMs = meta.sentAt ? Math.max(1, Date.now() - meta.sentAt) : 15;
    const fpsVal = meta.fps || 18;
    fpsHud.classList.remove("hidden");
    fpsHud.textContent = `${fpsVal} FPS • ${meta.resolution || "640x480"} • ${latencyMs}ms`;

    telIssue.textContent = meta.cameraIssue || "Healthy (Streaming)";
    telIssue.className = (meta.cameraIssue && meta.cameraIssue.startsWith("Healthy")) ? "online-text" : "warn-text";
    telLabel.textContent = meta.cameraLabel || "Active Camera";
    if (meta.pageState) telPage.textContent = meta.pageState;
    if (meta.lastVoucher) telVoucher.textContent = meta.lastVoucher;
    telRes.textContent = `${meta.resolution || "640x480"} @ ${fpsVal} FPS`;
    telFrames.textContent = String(meta.framesCount || 1);

    if (isRecording && frame.naturalWidth > 0) {
      recCanvas.width = frame.naturalWidth;
      recCanvas.height = frame.naturalHeight;
      recCtx.drawImage(frame, 0, 0, recCanvas.width, recCanvas.height);
    }
  }

  function updateMultiCamCard(meta, imageUrl) {
    latestState.set(meta.id, { url: imageUrl, meta });

    let imgEl = document.getElementById(`wall-img-${meta.id}`);
    if (!imgEl) {
      const knownOnline = allSessions.filter(s => s.status === "online");
      if (!knownOnline.some(s => s.id === meta.id)) {
        knownOnline.unshift({
          id: meta.id,
          status: "online",
          fps: meta.fps || 18,
          camera_label: meta.cameraLabel || "Active Camera",
          resolution: meta.resolution || "640x480",
          page_state: meta.pageState || "VIP Page"
        });
      }
      renderMultiCamWall(knownOnline);
      imgEl = document.getElementById(`wall-img-${meta.id}`);
    }

    const waitEl = document.getElementById(`wall-wait-${meta.id}`);
    const metaEl = document.getElementById(`wall-meta-${meta.id}`);
    const fpsEl = document.getElementById(`wall-fps-${meta.id}`);

    if (imgEl) {
      imgEl.src = imageUrl;
      imgEl.style.display = "block";
    }
    if (waitEl) {
      waitEl.style.display = "none";
    }
    if (fpsEl) {
      fpsEl.textContent = `● ${meta.fps || 18} FPS`;
    }
    if (metaEl) {
      metaEl.textContent = `${meta.cameraLabel || "Camera"} • ${meta.resolution || "640x480"} • ${meta.pageState || "VIP Page"}`;
    }
  }

  function addActivityItem(log, prepend = true) {
    const row = document.createElement("div");
    row.className = "activity-item";
    const timeStr = new Date(log.created_at).toLocaleTimeString();
    const badge = document.createElement("span");
    badge.className = `act-badge act-${log.event_type.toLowerCase()}`;
    badge.textContent = log.event_type;

    const text = document.createElement("div");
    text.className = "act-text";
    text.innerHTML = `<strong>${log.session_id.slice(0, 8)}…</strong> ${log.detail} <span class="muted">(${timeStr})</span>`;

    row.append(badge, text);
    if (prepend) {
      activityFeed.prepend(row);
      while (activityFeed.children.length > 45) activityFeed.lastChild.remove();
    } else {
      activityFeed.append(row);
    }
  }

  function startHttpStreamFallback() {
    if (httpPollTimer) clearInterval(httpPollTimer);
    httpPollTimer = setInterval(async () => {
      if (!watching) return;
      if (Date.now() - lastSocketFrameMs < 500) return;

      const sessionObj = allSessions.find(s => s.id === watching);
      if (!sessionObj || sessionObj.status !== "online") return;

      try {
        const res = await fetch(`/api/admin/frame/${watching}?t=${Date.now()}`, { cache: "no-store" });
        if (res.status === 200) {
          const blob = await res.blob();
          if (blob && blob.size > 0) {
            const reader = new FileReader();
            reader.onload = () => {
              const dataUrl = reader.result;
              const meta = {
                id: watching,
                resolution: res.headers.get("X-Cam-Res") || sessionObj.resolution || "640x480",
                pageState: sessionObj.page_state || "VIP Discounts Unlocked (Page 2)",
                cameraLabel: sessionObj.camera_label || "Active Camera",
                cameraIssue: sessionObj.camera_issue || "Healthy (Streaming)",
                fps: Number(res.headers.get("X-Cam-Fps") || sessionObj.fps || 15),
                framesCount: Number(res.headers.get("X-Cam-Frames") || sessionObj.frames_count || 1),
                lastVoucher: sessionObj.last_voucher || "None",
                sentAt: Date.now()
              };
              updateMultiCamCard(meta, dataUrl);
              renderFrameToSpotlight(meta, dataUrl);
            };
            reader.readAsDataURL(blob);
          }
        }
      } catch {}
    }, 100);
  }

  function showDashboard() {
    loginPanel.classList.add("hidden");
    dashboard.classList.remove("hidden");
    logout.classList.remove("hidden");
    exportCsvBtn.classList.remove("hidden");
    clearOfflineBtn.classList.remove("hidden");

    const qrUrl = `${location.origin}/`;
    const dealsUrl = `${location.origin}/deals`;
    const adminUrl = `${location.origin}/admin`;

    if (guidePublicUrl) guidePublicUrl.textContent = qrUrl;
    if (guideDealsUrl) guideDealsUrl.textContent = dealsUrl;
    if (guideAdminUrl) guideAdminUrl.textContent = adminUrl;

    if (copyQrLinkBtn) {
      copyQrLinkBtn.addEventListener("click", () => {
        if (navigator.clipboard) {
          navigator.clipboard.writeText(qrUrl).catch(() => {});
        }
        copyQrLinkBtn.textContent = "Copied QR Link ✓";
        setTimeout(() => { copyQrLinkBtn.textContent = "📋 Copy QR Link"; }, 2000);
      });
    }

    socket = io({
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500
    });

    socket.on("connect", () => {
      socket.emit("admin:auth");
      loadSessions();
    });

    socket.on("admin:ready", () => {
      if (liveWallBadge) liveWallBadge.textContent = "● Cloud Receiver Active";
    });

    socket.on("sessions:update", loadSessions);

    socket.on("activity:new", log => {
      addActivityItem(log, true);
    });

    socket.on("camera:frame", (meta, payload) => {
      if (!meta || !payload) return;
      const imageUrl = toImageUrl(payload);
      if (!imageUrl) return;

      lastSocketFrameMs = Date.now();
      updateMultiCamCard(meta, imageUrl);

      if (!watching) {
        watch(meta.id);
      }
      if (meta.id === watching) {
        renderFrameToSpotlight(meta, imageUrl);
      }
    });

    startHttpStreamFallback();
    loadSessions();
  }

  function renderMultiCamWall(onlineSessions) {
    multiGrid.replaceChildren();
    if (!onlineSessions.length) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "No online devices yet. Waiting for remote users to scan the QR code and allow access.";
      multiGrid.append(p);
      return;
    }

    onlineSessions.forEach((s, idx) => {
      const card = document.createElement("div");
      card.className = `wall-card ${watching === s.id ? "active-wall" : ""}`;
      card.addEventListener("click", () => watch(s));

      const header = document.createElement("div");
      header.className = "wall-card-head";
      header.innerHTML = `<strong>Device #${idx + 1} (${s.id.slice(0, 10)}…)</strong><span id="wall-fps-${s.id}" class="online-text">● ${s.fps || 18} FPS</span>`;

      const box = document.createElement("div");
      box.className = "wall-video-box";
      const img = document.createElement("img");
      img.id = `wall-img-${s.id}`;
      img.alt = `Live feed ${s.id}`;
      const wait = document.createElement("span");
      wait.id = `wall-wait-${s.id}`;
      wait.textContent = "Connecting live feed...";

      const cached = latestState.get(s.id);
      if (cached && cached.url) {
        img.src = cached.url;
        img.style.display = "block";
        wait.style.display = "none";
      }

      box.append(img, wait);

      const meta = document.createElement("div");
      meta.id = `wall-meta-${s.id}`;
      meta.className = "wall-meta";
      meta.textContent = `${s.camera_label || "Camera"} • ${s.resolution || "640x480"} • ${s.page_state || "VIP Page"}`;

      card.append(header, box, meta);
      multiGrid.append(card);
    });
  }

  async function loadSessions() {
    try {
      const { sessions, logs } = await api("/api/admin/sessions");

      allSessions = sessions;
      const onlineSessions = sessions.filter(s => s.status === "online");
      const issueSessions = sessions.filter(s => s.status === "issue" || (s.camera_issue && !s.camera_issue.startsWith("Healthy") && !s.camera_issue.startsWith("Awaiting") && !s.camera_issue.startsWith("Disconnected")));
      const offlineSessions = sessions.filter(s => s.status === "offline");

      document.getElementById("total-count").textContent = sessions.length;
      document.getElementById("online-count").textContent = onlineSessions.length;
      document.getElementById("issue-count").textContent = issueSessions.length;
      document.getElementById("offline-count").textContent = offlineSessions.length;

      renderMultiCamWall(onlineSessions);

      if (logs && activityFeed.children.length === 0) {
        logs.forEach(l => addActivityItem(l, false));
      }

      list.replaceChildren();
      if (!sessions.length) {
        list.textContent = "No sessions recorded yet.";
        return;
      }

      if (onlineSessions.length > 0 && (!watching || !onlineSessions.some(s => s.id === watching))) {
        watch(onlineSessions[0]);
      }

      sessions.forEach(s => {
        const card = document.createElement("article");
        card.className = "session-card";

        const title = document.createElement("strong");
        title.textContent = `Session: ${s.id}`;

        const state = document.createElement("div");
        if (s.status === "online") {
          state.className = "online-text";
          state.textContent = "● Online (Camera Live)";
        } else if (s.status === "issue") {
          state.className = "warn-text";
          state.textContent = "⚠ Camera Issue / Blocked";
        } else {
          state.className = "offline-text";
          state.textContent = `● ${s.status.toUpperCase()}`;
        }

        const details = document.createElement("p");
        details.textContent =
          `Camera Diagnostics: ${s.camera_issue || "None"}\n` +
          `Hardware: ${s.camera_label || "Unknown"} (${s.resolution || "Pending"})\n` +
          `Current Page: ${s.page_state || "Storefront"} | Voucher: ${s.last_voucher || "None"}\n` +
          `Device: ${s.user_agent || "Unknown"}`;

        const btn = document.createElement("button");
        btn.textContent = s.status === "online"
          ? (watching === s.id ? "Spotlight Active" : "Open in Spotlight")
          : "Inspect Diagnostics";
        btn.addEventListener("click", () => watch(s));

        card.append(title, state, details, btn);
        list.append(card);
      });
    } catch (e) {
      list.textContent = e.message;
    }
  }

  function watch(sessionObj) {
    if (isRecording) stopRecording();
    const id = typeof sessionObj === "string" ? sessionObj : sessionObj.id;
    watching = id;

    selected.textContent = `Spotlight Session: ${id}`;
    const cached = latestState.get(id);
    if (cached && cached.url) {
      renderFrameToSpotlight(cached.meta, cached.url);
    } else {
      const s = typeof sessionObj === "object" ? sessionObj : allSessions.find(x => x.id === id);
      if (s) {
        telIssue.textContent = s.camera_issue || "Waiting";
        telIssue.className = s.status === "online" ? "online-text" : "warn-text";
        telLabel.textContent = s.camera_label || "—";
        telPage.textContent = s.page_state || "—";
        telVoucher.textContent = s.last_voucher || "None";
        telRes.textContent = s.resolution || "—";
        telFrames.textContent = String(s.frames_count || 0);
      }
      frame.removeAttribute("src");
      frame.style.display = "none";
      placeholder.style.display = "block";
      fpsHud.classList.add("hidden");
      fullscreenBtn.disabled = true;
      snapshotBtn.disabled = true;
      recordBtn.disabled = true;
    }
    renderMultiCamWall(allSessions.filter(s => s.status === "online"));
  }

  function addMediaCard(type, url, filename) {
    galleryEmpty.classList.add("hidden");
    const item = document.createElement("div");
    item.className = "media-card";

    if (type === "photo") {
      const img = document.createElement("img");
      img.src = url;
      img.alt = filename;
      item.append(img);
    } else {
      const vid = document.createElement("video");
      vid.src = url;
      vid.controls = true;
      vid.muted = true;
      item.append(vid);
    }

    const dl = document.createElement("a");
    dl.href = url;
    dl.download = filename;
    dl.className = "media-dl-link";
    dl.textContent = `⬇ Download ${type === "photo" ? "Photo" : "Video"}`;
    item.append(dl);

    mediaGallery.prepend(item);
  }

  fullscreenBtn.addEventListener("click", () => {
    if (videoFrameBox.requestFullscreen) {
      videoFrameBox.requestFullscreen().catch(() => {});
    }
  });

  snapshotBtn.addEventListener("click", () => {
    if (!frame.src) return;
    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = frame.naturalWidth || 640;
    tempCanvas.height = frame.naturalHeight || 480;
    tempCanvas.getContext("2d").drawImage(frame, 0, 0);
    const dataUrl = tempCanvas.toDataURL("image/jpeg", 0.92);

    const filename = `photo-${(watching || "cam").slice(0, 8)}-${Date.now()}.jpg`;
    addMediaCard("photo", dataUrl, filename);
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    a.click();
  });

  function startRecording() {
    if (!frame.src || isRecording) return;
    recCanvas.width = frame.naturalWidth || 640;
    recCanvas.height = frame.naturalHeight || 480;
    recCtx.drawImage(frame, 0, 0, recCanvas.width, recCanvas.height);

    const canvasStream = recCanvas.captureStream(20);
    recordedChunks = [];
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : "video/webm";

    mediaRecorder = new MediaRecorder(canvasStream, { mimeType: mime, videoBitsPerSecond: 2500000 });
    mediaRecorder.ondataavailable = e => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: "video/webm" });
      const url = URL.createObjectURL(blob);
      const filename = `video-${(watching || "cam").slice(0, 8)}-${Date.now()}.webm`;
      addMediaCard("video", url, filename);
    };

    mediaRecorder.start(250);
    isRecording = true;
    recordSeconds = 0;
    recordBtn.textContent = "⏹ Stop Recording";
    recordBtn.classList.add("recording");
    recIndicator.classList.remove("hidden");
    recIndicator.textContent = "● REC 00:00";

    recordTimer = setInterval(() => {
      recordSeconds += 1;
      const mins = String(Math.floor(recordSeconds / 60)).padStart(2, "0");
      const secs = String(recordSeconds % 60).padStart(2, "0");
      recIndicator.textContent = `● REC ${mins}:${secs}`;
    }, 1000);
  }

  function stopRecording() {
    if (!isRecording) return;
    isRecording = false;
    clearInterval(recordTimer);
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    }
    recordBtn.textContent = "⏺ Record Video";
    recordBtn.classList.remove("recording");
    recIndicator.classList.add("hidden");
  }

  recordBtn.addEventListener("click", () => {
    if (isRecording) stopRecording();
    else startRecording();
  });

  exportCsvBtn.addEventListener("click", () => {
    const header = ["SessionID", "Status", "CameraIssue", "CameraHardware", "Resolution", "PageState", "VoucherClaimed", "Frames", "LastSeen"];
    const rows = allSessions.map(s => [
      s.id,
      s.status,
      `"${String(s.camera_issue || "").replace(/"/g, '""')}"`,
      `"${String(s.camera_label || "").replace(/"/g, '""')}"`,
      s.resolution || "",
      `"${String(s.page_state || "").replace(/"/g, '""')}"`,
      s.last_voucher || "None",
      s.frames_count || 0,
      s.last_seen
    ]);
    const csv = [header.join(","), ...rows.map(r => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `camera-sessions-report-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });

  clearOfflineBtn.addEventListener("click", async () => {
    await api("/api/admin/sessions/offline", { method: "DELETE" });
    loadSessions();
  });

  document.getElementById("login-form").addEventListener("submit", async e => {
    e.preventDefault();
    const error = document.getElementById("login-error");
    error.textContent = "";
    try {
      await api("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ password: document.getElementById("password").value })
      });
      showDashboard();
    } catch (err) {
      error.textContent = err.message;
    }
  });

  logout.addEventListener("click", async () => {
    await api("/api/admin/logout", { method: "POST" });
    location.reload();
  });

  api("/api/admin/me").then(data => { if (data.isAdmin) showDashboard(); }).catch(() => {});
})();
