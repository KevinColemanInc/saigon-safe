(function () {
  const fillableFieldSelector = [
    'input:not([type="hidden"]):not([disabled])',
    "textarea:not([disabled])",
    "select:not([disabled])",
    "span[data-bwautofill]",
  ].join(", ");

  let autofillScriptsRequested = false;
  let delayedCheckTimeout: number | undefined;
  let focusListenerInstalled = false;

  const cleanup = () => {
    if (delayedCheckTimeout != null) {
      clearTimeout(delayedCheckTimeout);
      delayedCheckTimeout = undefined;
    }

    if (focusListenerInstalled) {
      document.removeEventListener("focusin", handleFocusIn, true);
      focusListenerInstalled = false;
    }
  };

  const requestAutofillScripts = () => {
    if (autofillScriptsRequested) {
      return;
    }

    autofillScriptsRequested = true;
    cleanup();
    void chrome.runtime.sendMessage({ command: "triggerAutofillScriptInjection" });
  };

  const installFocusListener = () => {
    if (focusListenerInstalled) {
      return;
    }

    focusListenerInstalled = true;
    document.addEventListener("focusin", handleFocusIn, true);
  };

  const handleFocusIn = (event: FocusEvent) => {
    if (event.target instanceof Element && event.target.matches(fillableFieldSelector)) {
      requestAutofillScripts();
    }
  };

  const checkForFillableFields = () => {
    if (document.querySelector(fillableFieldSelector) != null) {
      requestAutofillScripts();
      return;
    }

    installFocusListener();

    if (delayedCheckTimeout == null) {
      delayedCheckTimeout = window.setTimeout(() => {
        delayedCheckTimeout = undefined;
        if (document.querySelector(fillableFieldSelector) != null) {
          requestAutofillScripts();
        }
      }, 1500);
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkForFillableFields, { once: true });
  } else {
    checkForFillableFields();
  }

  window.addEventListener("load", checkForFillableFields, { once: true });
})();
