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

// Font Awesome 4.7 icons (`fa fa-*` classes, also in the tool configurations), served with
// the app instead of from a CDN. Rspack copies the font files the stylesheet refers to.
import 'font-awesome/css/font-awesome.css';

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
