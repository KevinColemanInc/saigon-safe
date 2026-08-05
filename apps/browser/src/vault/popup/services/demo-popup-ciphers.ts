import { CipherId } from "@bitwarden/common/types/guid";
import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";

const DAY_IN_MS = 24 * 60 * 60 * 1000;

type DemoCipherSeed = {
  id: string;
  name: string;
  username: string;
  uri: string;
  password: string;
  favorite?: boolean;
  lastUsedDaysAgo: number;
};

const demoCipherSeeds: DemoCipherSeed[] = [
  {
    id: "demo-google-workspace",
    name: "Google Workspace",
    username: "mila.thorne@northstarstudio.com",
    uri: "https://accounts.google.com",
    password: "Harbor!Signal2042",
    favorite: true,
    lastUsedDaysAgo: 0,
  },
  {
    id: "demo-github",
    name: "GitHub",
    username: "rowan.kim@neonforge.dev",
    uri: "https://github.com/login",
    password: "Branch&Anchor2041",
    favorite: true,
    lastUsedDaysAgo: 1,
  },
  {
    id: "demo-figma",
    name: "Figma",
    username: "jules.harper@pixelharbor.design",
    uri: "https://www.figma.com/login",
    password: "Canvas!Orbit2039",
    favorite: true,
    lastUsedDaysAgo: 2,
  },
  {
    id: "demo-notion",
    name: "Notion",
    username: "samir.patel@brightledger.co",
    uri: "https://www.notion.so/login",
    password: "Quartz&Page2038",
    lastUsedDaysAgo: 3,
  },
  {
    id: "demo-slack",
    name: "Slack",
    username: "ava.mercer@horizonops.io",
    uri: "https://app.slack.com/client",
    password: "Signal!Meeting2040",
    favorite: true,
    lastUsedDaysAgo: 4,
  },
  {
    id: "demo-linear",
    name: "Linear",
    username: "declan.price@forgepoint.app",
    uri: "https://linear.app/login",
    password: "Roadmap!North2037",
    lastUsedDaysAgo: 5,
  },
  {
    id: "demo-stripe",
    name: "Stripe",
    username: "nina.garcia@northstarcommerce.com",
    uri: "https://dashboard.stripe.com/login",
    password: "Ledger!Pilot2036",
    lastUsedDaysAgo: 6,
  },
  {
    id: "demo-linkedin",
    name: "LinkedIn",
    username: "cameron.reed@atlasadvisory.co",
    uri: "https://www.linkedin.com/login",
    password: "Profile!Summit2035",
    lastUsedDaysAgo: 7,
  },
  {
    id: "demo-dropbox",
    name: "Dropbox",
    username: "eli.bennett@vervetlabs.com",
    uri: "https://www.dropbox.com/login",
    password: "Archive!Beacon2034",
    lastUsedDaysAgo: 8,
  },
  {
    id: "demo-airbnb",
    name: "Airbnb",
    username: "maya.chen@tripthread.co",
    uri: "https://www.airbnb.com/login",
    password: "Compass!Stay2033",
    lastUsedDaysAgo: 9,
  },
  {
    id: "demo-amazon",
    name: "Amazon",
    username: "owen.clarke@maplefield.co",
    uri: "https://www.amazon.com/ap/signin",
    password: "Parcel!Harbor2032",
    lastUsedDaysAgo: 10,
  },
  {
    id: "demo-netflix",
    name: "Netflix",
    username: "zoe.hart@streamhouse.media",
    uri: "https://www.netflix.com/login",
    password: "Cinema!Signal2031",
    lastUsedDaysAgo: 11,
  },
];

export function buildDemoPopupCiphers(): CipherView[] {
  const now = Date.now();

  return demoCipherSeeds.map((seed) => {
    const login = new LoginView();
    login.username = seed.username;
    login.password = seed.password;

    const loginUri = new LoginUriView();
    loginUri.uri = seed.uri;
    login.uris = [loginUri];

    const cipher = new CipherView();
    cipher.id = seed.id as CipherId;
    cipher.type = CipherType.Login;
    cipher.name = seed.name;
    cipher.favorite = !!seed.favorite;
    cipher.login = login;
    cipher.localData = {
      lastUsedDate: now - seed.lastUsedDaysAgo * DAY_IN_MS,
    } as CipherView["localData"];

    return cipher;
  });
}
