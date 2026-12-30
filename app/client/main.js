// Client entry point (package.json meteor.mainModule.client).
//
// Rspack needs an explicit entry and does not load files from client/ and
// libs/ automatically, as Meteor's eager loading did. These imports follow
// the order in which Meteor used to load those files: HTML templates first,
// then deeper paths before shallower ones, then main.js last.
//
// The CSS in client/css/ is still compiled by Meteor; it is listed under
// meteor.modules in package.json.

import { i18n } from 'meteor/universe:i18n';
import en from '../libs/i18n/en.i18n.json';
import lv from '../libs/i18n/lv.i18n.json';

import './templates/main.html';

// Font Awesome 7 Free icons, served with the app. Rspack copies the font files the stylesheets
// refer to. The markup uses Font Awesome 7 names: `fa` (short for `fa-solid`), `fa-regular`
// and `fa-brands`. The v4 shims render the Font Awesome 4 names stored in the database (tool
// configurations, project icons), which the templates show as `fa {{icon}}`: the shims need the
// `fa` class there.
import '@fortawesome/fontawesome-free/css/all.css';
import '@fortawesome/fontawesome-free/css/v4-shims.css';

// Meteor's universe:i18n compiler used to register libs/i18n/*.i18n.json when
// it loaded them eagerly. Rspack imports them as plain JSON, so register them
// here, as that compiler did.
i18n.addTranslations('en', en);
i18n.addTranslations('lv', lv);

import './js/custom/owlgred/import_index.js';
import './js/custom/vq/import_index.js';
import './js/platform/import_index.js';
import '../libs/3rdparty/konva.js';

import './js/_tempInitGlobals.js';
import '../libs/router.js';

import './templates/main.js';
