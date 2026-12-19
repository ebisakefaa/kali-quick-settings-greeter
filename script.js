(function () {
    const DAYS = [
        "SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY",
        "THURSDAY", "FRIDAY", "SATURDAY"
    ];
    const MONTHS = [
        "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
        "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"
    ];

    const clockHourEl = document.getElementById("clock-hour");
    const clockMinEl = document.getElementById("clock-min");
    const clockSecEl = document.getElementById("clock-sec");
    const datePillEl = document.getElementById("date-pill");
    const formEl = document.getElementById("login-form");
    const userPillStatic = document.getElementById("user-pill-static");
    const userSelect = document.getElementById("user-select");
    const passwordInput = document.getElementById("password");
    const unlockBtn = document.getElementById("unlock-btn");
    const errorMsg = document.getElementById("error-msg");
    const blankOverlay = document.getElementById("blank-overlay");
    const screenOffBtn = document.getElementById("screen-off-btn");

    let awaitingPromptType = null;
    let pendingUsername = null;
    let pendingPassword = null;
    let ignoreNextCancelComplete = false;
    let reauthTimer = null;
    let authStartTimer = null;
    let waitTimer = null;
    let startingSession = false;

    function logState(msg) {
        if (window.console && typeof console.log === "function") {
            console.log("[kali-custom] " + msg);
        }
    }

    function updateClock() {
        const now = new Date();
        const rawH = now.getHours();
        const period = rawH >= 12 ? "PM" : "AM";
        const h12 = String(rawH % 12 || 12).padStart(2, "0");
        const min = String(now.getMinutes()).padStart(2, "0");
        const sec = String(now.getSeconds()).padStart(2, "0");

        clockHourEl.textContent = h12;
        clockMinEl.textContent = min;
        clockSecEl.textContent = ":" + sec;
        datePillEl.textContent =
            DAYS[now.getDay()] +
            ", " +
            MONTHS[now.getMonth()] +
            " " +
            now.getDate() +
            " \u2022 " +
            period;
    }

    updateClock();
    setInterval(updateClock, 500);

    function setMessage(text, isError) {
        errorMsg.textContent = text || "";
        if (isError) {
            errorMsg.classList.add("error");
        } else {
            errorMsg.classList.remove("error");
        }
    }

    function clearWaitTimer() {
        clearTimeout(waitTimer);
        waitTimer = null;
    }

    function startWaitTimer(timeoutMessage) {
        clearWaitTimer();
        waitTimer = setTimeout(() => {
            if (startingSession) return;
            unlockBtn.disabled = false;
            pendingUsername = null;
            pendingPassword = null;
            awaitingPromptType = null;
            setMessage(timeoutMessage, true);
            logState("TIMEOUT: " + timeoutMessage);
        }, 6000);
    }

    function sendResponse(value, stageLabel, timeoutMsg) {
        setMessage(stageLabel, false);
        startWaitTimer(timeoutMsg);
        try {
            logState(
                "respond(" +
                    stageLabel +
                    "), in_auth=" +
                    String(window.lightdm.in_authentication)
            );
            window.lightdm.respond(value);
        } catch (err) {
            clearWaitTimer();
            unlockBtn.disabled = false;
            pendingUsername = null;
            pendingPassword = null;
            awaitingPromptType = null;
            const detail = err && err.message ? err.message : String(err);
            setMessage("respond error: " + detail, true);
            logState("respond error: " + detail);
        }
    }

    function callAuthenticate() {
        ignoreNextCancelComplete = false;
        try {
            logState("authenticate(null)");
            window.lightdm.authenticate(null);
        } catch (err) {
            clearWaitTimer();
            unlockBtn.disabled = false;
            pendingUsername = null;
            pendingPassword = null;
            awaitingPromptType = null;
            const detail = err && err.message ? err.message : String(err);
            setMessage("authenticate error: " + detail, true);
            logState("authenticate error: " + detail);
        }
    }

    function beginAuth() {
        if (!window.lightdm || startingSession) return;
        clearTimeout(reauthTimer);
        clearTimeout(authStartTimer);
        awaitingPromptType = null;

        if (
            window.lightdm.in_authentication &&
            typeof window.lightdm.cancel_authentication === "function"
        ) {
            ignoreNextCancelComplete = true;
            try {
                logState("cancel_authentication()");
                window.lightdm.cancel_authentication();
            } catch (err) {
                ignoreNextCancelComplete = false;
                logState("cancel_authentication error: " + String(err));
            }
            authStartTimer = setTimeout(() => {
                callAuthenticate();
            }, 100);
            return;
        }
        callAuthenticate();
    }

    function pickX11Session() {
        const sessions =
            window.lightdm.sessions && window.lightdm.sessions.length
                ? Array.from(window.lightdm.sessions)
                : [];
        const keys = sessions.map((s) => s.key);
        const def = window.lightdm.default_session;

        if (keys.includes("lightdm-xsession")) return "lightdm-xsession";
        if (keys.includes("xfce")) return "xfce";
        if (def && keys.includes(def) && !String(def).toLowerCase().includes("wayland")) {
            return def;
        }
        const nonWayland = sessions.find(
            (s) => !String(s.key || "").toLowerCase().includes("wayland")
        );
        return nonWayland ? nonWayland.key : (keys[0] || def || null);
    }

    function onShowMessage(text, type) {
        logState("show_message(" + String(type) + "): " + String(text));
        if (!text) return;
        setMessage(text, type === "error");
        if (type === "error" && !startingSession) {
            clearWaitTimer();
            pendingUsername = null;
            pendingPassword = null;
            unlockBtn.disabled = false;
        }
    }

    function onShowPrompt(text, type) {
        const promptType = Number(type);
        awaitingPromptType = promptType;
        logState(
            "show_prompt(type=" +
                String(type) +
                ", in_auth=" +
                String(window.lightdm.in_authentication) +
                "): " +
                String(text)
        );

        if (promptType === 0) {
            if (pendingUsername !== null) {
                const userReply = pendingUsername;
                pendingUsername = null;
                awaitingPromptType = null;
                sendResponse(
                    userReply,
                    "Sending username...",
                    "Stalled: username sent, no password prompt callback."
                );
                return;
            }

            clearWaitTimer();
            unlockBtn.disabled = false;
            if (userSelect.value) {
                passwordInput.type = "password";
                passwordInput.placeholder = "PASSWORD REQUIRED";
            } else {
                passwordInput.type = "text";
                passwordInput.placeholder = "USERNAME REQUIRED";
            }
            if (blankOverlay.style.display !== "block") {
                passwordInput.focus();
            }
            return;
        }

        if (pendingPassword !== null) {
            const passReply = pendingPassword;
            pendingPassword = null;
            awaitingPromptType = null;
            sendResponse(
                passReply,
                "Checking password...",
                "Stalled: password sent, no authentication_complete callback."
            );
            return;
        }

        clearWaitTimer();
        passwordInput.value = "";
        passwordInput.type = "password";
        passwordInput.placeholder = "PASSWORD REQUIRED";
        unlockBtn.disabled = false;

        if (blankOverlay.style.display !== "block") {
            passwordInput.focus();
        }
    }

    function onAuthComplete() {
        if (!window.lightdm) return;
        if (ignoreNextCancelComplete) {
            ignoreNextCancelComplete = false;
            logState("ignored authentication_complete from cancel");
            return;
        }

        clearWaitTimer();
        logState(
            "authentication_complete(is_authenticated=" +
                String(window.lightdm.is_authenticated) +
                ")"
        );

        if (window.lightdm.is_authenticated) {
            if (startingSession) return;
            startingSession = true;
            setMessage("Starting session...", false);

            const session = pickX11Session();
            logState("start_session(" + String(session) + ")");

            document.documentElement.classList.add("session-starting");
            setTimeout(() => {
                if (!session) {
                    startingSession = false;
                    unlockBtn.disabled = false;
                    document.documentElement.classList.remove("session-starting");
                    setMessage("No desktop session found.", true);
                    return;
                }
                try {
                    window.lightdm.start_session(session);
                } catch (err) {
                    startingSession = false;
                    unlockBtn.disabled = false;
                    document.documentElement.classList.remove("session-starting");
                    const detail = err && err.message ? err.message : String(err);
                    setMessage("start_session error: " + detail, true);
                }
            }, 250);
        } else {
            unlockBtn.disabled = false;
            passwordInput.value = "";
            awaitingPromptType = null;
            pendingUsername = null;
            pendingPassword = null;
            if (userSelect.options.length === 0) {
                userPillStatic.textContent = "USER";
            }
            setMessage("Authentication failed.", true);
            reauthTimer = setTimeout(() => {
                beginAuth();
            }, 1200);
        }
    }

    function onAutologinExpired() {
        logState("autologin_timer_expired()");
    }

    function populateUsers() {
        const users =
            window.lightdm.users && window.lightdm.users.length
                ? Array.from(window.lightdm.users)
                : [];
        userSelect.innerHTML = "";

        if (users.length === 0) {
            userSelect.style.display = "none";
            userPillStatic.style.display = "flex";
            userPillStatic.textContent = "USER";
            return null;
        }

        users.forEach((user) => {
            const option = document.createElement("option");
            option.value = user.username;
            option.textContent = (user.display_name || user.username).toUpperCase();
            userSelect.appendChild(option);
        });

        if (users.length === 1) {
            userSelect.style.display = "none";
            userPillStatic.style.display = "flex";
            userPillStatic.textContent = (
                users[0].display_name || users[0].username
            ).toUpperCase();
        } else {
            userPillStatic.style.display = "none";
            userSelect.style.display = "block";
        }
        return users[0].username;
    }

    function wirePowerButton(btn, titleEl, subEl, titleText, subText, canFlag, actionFn, requireConfirm) {
        if (!btn) return;
        if (canFlag === false || typeof actionFn !== "function") {
            btn.disabled = true;
            return;
        }

        titleEl.textContent = titleText;
        subEl.textContent = subText;
        if (!requireConfirm) {
            btn.addEventListener("click", actionFn);
            return;
        }

        let confirmTimer = null;
        btn.dataset.armed = "false";

        btn.addEventListener("click", () => {
            if (btn.dataset.armed === "true") {
                clearTimeout(confirmTimer);
                btn.dataset.armed = "false";
                btn.classList.remove("armed");
                titleEl.textContent = titleText;
                subEl.textContent = subText;
                actionFn();
                return;
            }

            btn.dataset.armed = "true";
            btn.classList.add("armed");
            titleEl.textContent = "CONFIRM?";
            subEl.textContent = "CLICK AGAIN";
            confirmTimer = setTimeout(() => {
                btn.dataset.armed = "false";
                btn.classList.remove("armed");
                titleEl.textContent = titleText;
                subEl.textContent = subText;
            }, 3500);
        });
    }

    function screenOff() {
        passwordInput.blur();
        blankOverlay.style.display = "block";

        const wakeUp = (e) => {
            if (
                e &&
                e.type === "keydown" &&
                e.key !== "Enter" &&
                e.key !== "Escape" &&
                e.key !== " "
            ) {
                return;
            }
            if (e && e.type === "keydown") {
                e.preventDefault();
            }
            blankOverlay.style.display = "none";
            window.removeEventListener("mousemove", wakeUp);
            window.removeEventListener("mousedown", wakeUp);
            window.removeEventListener("keydown", wakeUp);
            passwordInput.focus();
        };

        setTimeout(() => {
            window.addEventListener("mousemove", wakeUp);
            window.addEventListener("mousedown", wakeUp);
            window.addEventListener("keydown", wakeUp);
        }, 400);
    }

    screenOffBtn.addEventListener("click", screenOff);

    formEl.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!window.lightdm || startingSession) return;

        const value = passwordInput.value;
        unlockBtn.disabled = true;

        if (awaitingPromptType === 0 && userSelect.value) {
            pendingUsername = null;
            pendingPassword = value;
            awaitingPromptType = null;
            sendResponse(
                userSelect.value,
                "Sending username...",
                "Stalled: username sent, no password prompt callback."
            );
        } else if (awaitingPromptType === 0) {
            awaitingPromptType = null;
            passwordInput.value = "";
            userPillStatic.textContent = (value || "USER").toUpperCase();
            sendResponse(
                value,
                "Sending username...",
                "Stalled: username sent, no password prompt callback."
            );
        } else if (awaitingPromptType === 1) {
            awaitingPromptType = null;
            sendResponse(
                value,
                "Checking password...",
                "Stalled: password sent, no authentication_complete callback."
            );
        } else {
            pendingUsername = userSelect.value || null;
            pendingPassword = value;
            setMessage("Waiting for prompt...", false);
            startWaitTimer("Stalled: authenticate(null) sent, no show_prompt callback.");
            beginAuth();
        }
    });

    userSelect.addEventListener("change", () => {
        clearWaitTimer();
        setMessage("", false);
        passwordInput.value = "";
        pendingUsername = null;
        pendingPassword = null;
        unlockBtn.disabled = false;
        beginAuth();
    });

    window.addEventListener("GreeterReady", () => {
        if (!window.lightdm) {
            setMessage("LightDM API unavailable.", true);
            return;
        }

        try {
            window.lightdm.show_message.connect(onShowMessage);
            window.lightdm.show_prompt.connect(onShowPrompt);
            window.lightdm.authentication_complete.connect(onAuthComplete);
            window.lightdm.autologin_timer_expired.connect(onAutologinExpired);
        } catch (err) {
            const detail = err && err.message ? err.message : String(err);
            setMessage("Signal connect error: " + detail, true);
            logState("connect error: " + detail);
            return;
        }

        const firstUser = populateUsers();
        logState(
            "GreeterReady, firstUser=" +
                String(firstUser) +
                ", in_auth=" +
                String(window.lightdm.in_authentication)
        );

        wirePowerButton(
            document.getElementById("power-btn"),
            document.getElementById("power-title"),
            document.getElementById("power-sub"),
            "POWER",
            "SHUT DOWN",
            window.lightdm.can_shutdown,
            typeof window.lightdm.shutdown === "function"
                ? () => window.lightdm.shutdown()
                : null,
            true
        );
        wirePowerButton(
            document.getElementById("restart-btn"),
            document.getElementById("restart-title"),
            document.getElementById("restart-sub"),
            "REBOOT",
            "RESTART",
            window.lightdm.can_restart,
            typeof window.lightdm.restart === "function"
                ? () => window.lightdm.restart()
                : null,
            true
        );
        wirePowerButton(
            document.getElementById("suspend-btn"),
            document.getElementById("suspend-title"),
            document.getElementById("suspend-sub"),
            "SLEEP",
            "SUSPEND",
            window.lightdm.can_suspend,
            typeof window.lightdm.suspend === "function"
                ? () => window.lightdm.suspend()
                : null,
            false
        );

        beginAuth();
    });
})();
