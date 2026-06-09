import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";

type InitContextMenuItems = Omit<chrome.contextMenus.CreateProperties, "contexts"> & {
  requiresUnblockedUri?: boolean;
  requiresFeatureFlag?: FeatureFlag;
};

export { InitContextMenuItems };
