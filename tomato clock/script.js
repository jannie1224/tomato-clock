(() => {
  const FOCUS_SECONDS = 25 * 60;
  const STORAGE_KEYS = {
    TODOS: "pomodoro_todo_items_v1",
    TIMER: "pomodoro_focus_timer_v1",
  };

  // DOM 元素
  const timerDisplayEl = document.getElementById("timer-display");
  const timerStatusEl = document.getElementById("timer-status");
  const progressFillEl = document.getElementById("progress-fill");
  const startPauseBtn = document.getElementById("start-pause-btn");
  const resetBtn = document.getElementById("reset-btn");

  const todoForm = document.getElementById("todo-form");
  const todoInput = document.getElementById("todo-input");
  const todoListEl = document.getElementById("todo-list");
  const todoEmptyEl = document.getElementById("todo-empty");
  const todoCountEl = document.getElementById("todo-count");
  const todoFooterEl = document.getElementById("todo-footer");
  const clearCompletedBtn = document.getElementById("clear-completed-btn");

  // 狀態
  let timerState = loadTimerState();
  let todos = loadTodos();
  let tickIntervalId = null;
  let audioCtx = null;

  function loadStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // 忽略瀏覽器隱私模式或配額限制造成的儲存錯誤
    }
  }

  function loadTimerState() {
    const defaultState = {
      remainingSeconds: FOCUS_SECONDS,
      isRunning: false,
      endTimestamp: null,
      isCompleted: false,
    };

    const saved = loadStorage(STORAGE_KEYS.TIMER, null);
    if (!saved || typeof saved !== "object") {
      return defaultState;
    }

    if (saved.isRunning && typeof saved.endTimestamp === "number") {
      const diffSeconds = Math.ceil((saved.endTimestamp - Date.now()) / 1000);
      if (diffSeconds > 0) {
        return {
          remainingSeconds: Math.min(diffSeconds, FOCUS_SECONDS),
          isRunning: true,
          endTimestamp: saved.endTimestamp,
          isCompleted: false,
        };
      }
      return {
        remainingSeconds: 0,
        isRunning: false,
        endTimestamp: null,
        isCompleted: true,
      };
    }

    const remaining =
      typeof saved.remainingSeconds === "number"
        ? Math.max(0, Math.min(Math.floor(saved.remainingSeconds), FOCUS_SECONDS))
        : FOCUS_SECONDS;

    return {
      remainingSeconds: remaining,
      isRunning: false,
      endTimestamp: null,
      isCompleted: remaining === 0,
    };
  }

  function saveTimerState() {
    saveStorage(STORAGE_KEYS.TIMER, timerState);
  }

  function loadTodos() {
    const saved = loadStorage(STORAGE_KEYS.TODOS, []);
    if (!Array.isArray(saved)) return [];
    return saved
      .filter(
        (item) =>
          item &&
          typeof item.id === "string" &&
          typeof item.text === "string" &&
          typeof item.completed === "boolean"
      )
      .map((item) => ({
        id: item.id,
        text: item.text,
        completed: item.completed,
      }));
  }

  function saveTodos() {
    saveStorage(STORAGE_KEYS.TODOS, todos);
  }

  function formatTime(totalSeconds) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function unlockAudioContext() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioCtx) {
        audioCtx = new AudioContextClass();
      }
      if (audioCtx.state === "suspended") {
        audioCtx.resume();
      }
    } catch {
      // 忽略不支援 Web Audio 的環境
    }
  }

  function playCompletionChime() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioCtx) {
        audioCtx = new AudioContextClass();
      }
      if (audioCtx.state === "suspended") {
        audioCtx.resume();
      }

      const now = audioCtx.currentTime;
      const notes = [523.25, 659.25]; // C5 -> E5 柔和提示音
      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        const start = now + idx * 0.18;

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, start);

        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);

        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(start);
        osc.stop(start + 0.48);
      });
    } catch {
      // 忽略音效播放失敗
    }
  }

  function renderTimer() {
    const timeText = formatTime(timerState.remainingSeconds);
    timerDisplayEl.textContent = timeText;

    const elapsedRatio =
      ((FOCUS_SECONDS - timerState.remainingSeconds) / FOCUS_SECONDS) * 100;
    progressFillEl.style.width = `${Math.min(100, Math.max(0, elapsedRatio))}%`;

    if (timerState.isRunning) {
      timerStatusEl.textContent = "專注中";
      timerStatusEl.dataset.state = "running";
      startPauseBtn.textContent = "暫停";
      document.title = `${timeText} — 專注中`;
    } else if (timerState.isCompleted) {
      timerStatusEl.textContent = "專注完成";
      timerStatusEl.dataset.state = "completed";
      startPauseBtn.textContent = "開始";
      document.title = "時間到！ — 番茄鐘 & 待辦清單";
    } else if (timerState.remainingSeconds < FOCUS_SECONDS) {
      timerStatusEl.textContent = "已暫停";
      timerStatusEl.dataset.state = "paused";
      startPauseBtn.textContent = "開始";
      document.title = `${timeText} (暫停) — 番茄鐘`;
    } else {
      timerStatusEl.textContent = "準備專注";
      timerStatusEl.dataset.state = "idle";
      startPauseBtn.textContent = "開始";
      document.title = `${timeText} — 番茄鐘 & 待辦清單`;
    }
  }

  function stopInterval() {
    if (tickIntervalId !== null) {
      clearInterval(tickIntervalId);
      tickIntervalId = null;
    }
  }

  function tick() {
    if (!timerState.isRunning || typeof timerState.endTimestamp !== "number") {
      stopInterval();
      return;
    }

    const nextRemaining = Math.max(
      0,
      Math.ceil((timerState.endTimestamp - Date.now()) / 1000)
    );

    if (nextRemaining === timerState.remainingSeconds) {
      return;
    }

    timerState.remainingSeconds = nextRemaining;

    if (nextRemaining === 0) {
      timerState.isRunning = false;
      timerState.endTimestamp = null;
      timerState.isCompleted = true;
      stopInterval();
      saveTimerState();
      renderTimer();
      playCompletionChime();
      return;
    }

    saveTimerState();
    renderTimer();
  }

  function startInterval() {
    stopInterval();
    tickIntervalId = setInterval(tick, 250);
  }

  function startTimer() {
    unlockAudioContext();

    if (timerState.remainingSeconds <= 0) {
      timerState.remainingSeconds = FOCUS_SECONDS;
    }

    timerState.isRunning = true;
    timerState.isCompleted = false;
    timerState.endTimestamp = Date.now() + timerState.remainingSeconds * 1000;
    saveTimerState();
    renderTimer();
    startInterval();
  }

  function pauseTimer() {
    if (!timerState.isRunning) return;

    if (typeof timerState.endTimestamp === "number") {
      timerState.remainingSeconds = Math.max(
        0,
        Math.ceil((timerState.endTimestamp - Date.now()) / 1000)
      );
    }

    timerState.isRunning = false;
    timerState.endTimestamp = null;
    timerState.isCompleted = timerState.remainingSeconds === 0;
    stopInterval();
    saveTimerState();
    renderTimer();
  }

  function resetTimer() {
    stopInterval();
    timerState = {
      remainingSeconds: FOCUS_SECONDS,
      isRunning: false,
      endTimestamp: null,
      isCompleted: false,
    };
    saveTimerState();
    renderTimer();
  }

  function createTodoId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return `todo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function renderTodos() {
    todoListEl.innerHTML = "";

    todos.forEach((todo) => {
      const li = document.createElement("li");
      li.className = todo.completed ? "todo-item completed" : "todo-item";
      li.dataset.id = todo.id;

      const checkboxId = `todo-check-${todo.id}`;

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "todo-checkbox";
      checkbox.id = checkboxId;
      checkbox.checked = todo.completed;
      checkbox.setAttribute("aria-label", `標記「${todo.text}」為完成`);

      const label = document.createElement("label");
      label.className = "todo-label";
      label.htmlFor = checkboxId;
      label.textContent = todo.text;

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "todo-delete";
      deleteBtn.textContent = "×";
      deleteBtn.setAttribute("aria-label", `刪除「${todo.text}」`);

      li.append(checkbox, label, deleteBtn);
      todoListEl.appendChild(li);
    });

    const activeCount = todos.filter((todo) => !todo.completed).length;
    const completedCount = todos.length - activeCount;

    todoCountEl.textContent = `${activeCount} 項待完成`;
    todoEmptyEl.hidden = todos.length > 0;
    todoFooterEl.hidden = completedCount === 0;
  }

  function addTodo(rawText) {
    const text = rawText.trim();
    if (!text) return;

    todos.push({
      id: createTodoId(),
      text,
      completed: false,
    });
    saveTodos();
    renderTodos();
  }

  function toggleTodo(id) {
    const target = todos.find((todo) => todo.id === id);
    if (!target) return;
    target.completed = !target.completed;
    saveTodos();
    renderTodos();
  }

  function deleteTodo(id) {
    todos = todos.filter((todo) => todo.id !== id);
    saveTodos();
    renderTodos();
  }

  function clearCompletedTodos() {
    todos = todos.filter((todo) => !todo.completed);
    saveTodos();
    renderTodos();
  }

  // 事件綁定
  startPauseBtn.addEventListener("click", () => {
    if (timerState.isRunning) {
      pauseTimer();
    } else {
      startTimer();
    }
  });

  resetBtn.addEventListener("click", resetTimer);

  todoForm.addEventListener("submit", (event) => {
    event.preventDefault();
    addTodo(todoInput.value);
    todoInput.value = "";
    todoInput.focus();
  });

  todoListEl.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || !target.classList.contains("todo-checkbox")) {
      return;
    }
    const itemEl = target.closest(".todo-item");
    if (itemEl && itemEl.dataset.id) {
      toggleTodo(itemEl.dataset.id);
    }
  });

  todoListEl.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const deleteBtn = target.closest(".todo-delete");
    if (!deleteBtn) return;

    const itemEl = deleteBtn.closest(".todo-item");
    if (itemEl && itemEl.dataset.id) {
      deleteTodo(itemEl.dataset.id);
    }
  });

  clearCompletedBtn.addEventListener("click", clearCompletedTodos);

  // 初始化畫面與計時器
  renderTimer();
  renderTodos();
  if (timerState.isRunning) {
    startInterval();
  }
})();
