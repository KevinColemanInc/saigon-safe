import { AutofillerCommand, AutofillMessageCommand } from "../enums/autofill-message.enums";
import { setupExtensionDisconnectAction } from "../utils";

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", loadAutofiller);
} else {
  loadAutofiller();
}

function loadAutofiller() {
  let pageHref: null | string = null;
  let filledThisHref = false;
  let delayFillTimeout: number;
  let removeNavigationListeners: (() => void) | null = null;
  const handleExtensionDisconnect = () => {
    clearDelayFillTimeout();
    removeNavigationListeners?.();
    chrome.runtime.onMessage.removeListener(handleExtensionMessage);
  };
  const handleExtensionMessage = (message: any) => {
    if (message.command === "fillForm" && pageHref === message.url) {
      filledThisHref = true;
      return;
    }
    if (message.command === AutofillerCommand.disable) {
      handleExtensionDisconnect();
    }
  };

  setupExtensionEventListeners();
  triggerUserFillOnLoad();

  function triggerUserFillOnLoad() {
    doFillIfNeeded();
  }

  function doFillIfNeeded(force = false) {
    if (force || pageHref !== window.location.href) {
      if (!force) {
        // Some websites are slow and rendering all page content. Try to fill again later
        // if we haven't already.
        filledThisHref = false;
        clearDelayFillTimeout();
        delayFillTimeout = window.setTimeout(() => {
          if (!filledThisHref) {
            doFillIfNeeded(true);
          }
        }, 1500);
      }

      pageHref = window.location.href;
      // Report the page transition as a fact. The background buffers it
      // against monitoring state and decides whether it warrants a fill.
      const msg: any = {
        command: AutofillMessageCommand.pageTransitionDetected,
        sender: "autofiller",
      };

      void chrome.runtime.sendMessage(msg);
    }
  }

  function clearDelayFillTimeout() {
    if (delayFillTimeout) {
      window.clearTimeout(delayFillTimeout);
    }
  }

  function patchHistoryMethod<K extends "pushState" | "replaceState">(methodName: K) {
    const originalMethod = window.history[methodName];
    const patchedMethod: typeof originalMethod = function (this: History, ...args) {
      const result = originalMethod.apply(this, args);
      doFillIfNeeded();
      return result;
    };

    window.history[methodName] = patchedMethod;

    return () => {
      window.history[methodName] = originalMethod;
    };
  }

  function setupNavigationListeners() {
    const handleLocationChange = () => doFillIfNeeded();
    const removePushStatePatch = patchHistoryMethod("pushState");
    const removeReplaceStatePatch = patchHistoryMethod("replaceState");
    const navigationEvents: (keyof WindowEventMap)[] = ["pageshow", "popstate", "hashchange"];

    navigationEvents.forEach((eventName) =>
      window.addEventListener(eventName, handleLocationChange, { passive: true }),
    );

    return () => {
      removePushStatePatch();
      removeReplaceStatePatch();
      navigationEvents.forEach((eventName) =>
        window.removeEventListener(eventName, handleLocationChange),
      );
    };
  }

  function setupExtensionEventListeners() {
    setupExtensionDisconnectAction(handleExtensionDisconnect);
    chrome.runtime.onMessage.addListener(handleExtensionMessage);
    removeNavigationListeners = setupNavigationListeners();
  }
}
