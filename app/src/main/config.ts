// Product settings. Fill in the store values once the Polar product exists.
// The app and mascot names live in src/shared/brand.ts.
import { APP_NAME, MASCOT_NAME } from '../shared/brand';

export const config = {
  appName: APP_NAME,
  mascotName: MASCOT_NAME,
  price: '$9.99',
  trialDays: 7,
  defaultPort: 47615,
  store: {
    // Checkout page. Polar's checkout link (https://buy.polar.sh/polar_cl_...). Not a secret, nor are the IDs below.
    buyUrl: 'https://example.com/buy',
    // Polar organization ID (its Settings page). Until it is set, no key can be activated.
    organizationId: null as string | null,
    // The ID of the product's License Keys benefit, so keys for other products are refused.
    benefitId: null as string | null,
  },
  // The new-version check (update.ts): the file it reads once a day and the page the tray item opens.
  updates: {
    latestUrl: 'https://helo-win.vercel.app/latest.json',
    pageUrl: 'https://helo-win.vercel.app/changelog',
  },
  // The browser extension's store pages. Until they are set, Settings shows the "Load unpacked" steps.
  extension: {
    edge: null as string | null, // https://microsoftedge.microsoft.com/addons/detail/<id>
    chrome: null as string | null, // https://chromewebstore.google.com/detail/<id>
  },
};
