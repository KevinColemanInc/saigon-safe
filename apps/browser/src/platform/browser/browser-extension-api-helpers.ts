const SIDE_PANEL_KEY = "sidePanel";
const OPEN_KEY = "open";
const CLOSE_KEY = "close";
const SET_OPTIONS_KEY = "setOptions";
const OFFSCREEN_KEY = "offscreen";
const CREATE_DOCUMENT_KEY = "createDocument";
const CLOSE_DOCUMENT_KEY = "closeDocument";
const HAS_DOCUMENT_KEY = "hasDocument";
const REASON_KEY = "Reason";
const DOM_KEY = "dom";
const OPEN_OR_CLOSED_SHADOW_ROOT_KEY = "openOrClosedShadowRoot";

const BROWSER_BUILD_TARGETS = ["chrome", "edge", "firefox", "opera", "safari"] as const;

export type BrowserBuildTarget = (typeof BROWSER_BUILD_TARGETS)[number];

export type ChromeSidePanelApi = {
  open?: (options: { tabId?: number; windowId?: number }) => Promise<void>;
  close?: (options: { windowId: number }) => Promise<void>;
  setOptions?: (options: { path?: string; enabled?: boolean; tabId?: number }) => Promise<void>;
};

type ChromeOffscreenApi = {
  createDocument?: (params: chrome.offscreen.CreateParameters) => Promise<void>;
  closeDocument?: () => Promise<void>;
  hasDocument?: () => Promise<boolean>;
};

const OFFSCREEN_REASON_FALLBACKS = {
  TESTING: "TESTING",
  CLIPBOARD: "CLIPBOARD",
  LOCAL_STORAGE: "LOCAL_STORAGE",
} as const;

type OffscreenReasonName = keyof typeof OFFSCREEN_REASON_FALLBACKS;

export function getBrowserBuildTarget(): BrowserBuildTarget {
  const browser = process.env.BROWSER;
  if (BROWSER_BUILD_TARGETS.includes(browser as BrowserBuildTarget)) {
    return browser as BrowserBuildTarget;
  }

  return "chrome";
}

export function isFirefoxBuildTarget(): boolean {
  return getBrowserBuildTarget() === "firefox";
}

export function getChromeSidePanelApi(): ChromeSidePanelApi | null {
  if (typeof chrome === "undefined") {
    return null;
  }

  return ((chrome as any)?.[SIDE_PANEL_KEY] as ChromeSidePanelApi | undefined) ?? null;
}

export function getChromeOffscreenApi(): ChromeOffscreenApi | null {
  if (typeof chrome === "undefined") {
    return null;
  }

  return ((chrome as any)?.[OFFSCREEN_KEY] as ChromeOffscreenApi | undefined) ?? null;
}

export function getOffscreenReason(reason: OffscreenReasonName): chrome.offscreen.Reason {
  const runtimeReason = (getChromeOffscreenApi() as any)?.[REASON_KEY]?.[reason];
  return (runtimeReason ?? OFFSCREEN_REASON_FALLBACKS[reason]) as chrome.offscreen.Reason;
}

export function getChromeOpenOrClosedShadowRoot(node: Node): ShadowRoot | null {
  const openOrClosedShadowRoot = (chrome as any)?.[DOM_KEY]?.[OPEN_OR_CLOSED_SHADOW_ROOT_KEY];
  if (typeof openOrClosedShadowRoot !== "function") {
    return null;
  }

  try {
    return openOrClosedShadowRoot(node);
  } catch {
    return null;
  }
}

export function getNodeOpenOrClosedShadowRoot(node: Node): ShadowRoot | null {
  return ((node as any)?.[OPEN_OR_CLOSED_SHADOW_ROOT_KEY] as ShadowRoot | undefined) ?? null;
}

export const browserExtensionApiKeys = {
  close: CLOSE_KEY,
  closeDocument: CLOSE_DOCUMENT_KEY,
  createDocument: CREATE_DOCUMENT_KEY,
  hasDocument: HAS_DOCUMENT_KEY,
  open: OPEN_KEY,
  setOptions: SET_OPTIONS_KEY,
} as const;
