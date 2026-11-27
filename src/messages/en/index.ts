import account from './account.json'
import actions from './actions.json'
import admin from './admin.json'
import browse from './browse.json'
import common from './common.json'
import editor from './editor.json'
import forms from './forms.json'
import home from './home.json'
import lib from './lib.json'
import merge from './merge.json'
import missing from './missing.json'
import person from './person.json'
import photos from './photos.json'
import shell from './shell.json'
import tell from './tell.json'
import tree from './tree.json'

/**
 * Every interface string in English, one file per area of the app. Keys are
 * `area.name`, e.g. t('shell.recentChanges'). A new language is a sibling
 * folder with the same files and keys.
 */
const messages = { account, actions, admin, browse, common, editor, forms, home, lib, merge, missing, person, photos, shell, tell, tree }
export default messages
