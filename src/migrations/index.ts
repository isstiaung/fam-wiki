import * as migration_20261025_134534_initial from './20261025_134534_initial';
import * as migration_20261025_140901_tree_proposals from './20261025_140901_tree_proposals';
import * as migration_20261025_142733_article_search from './20261025_142733_article_search';
import * as migration_20261025_143337_kinship_terms from './20261025_143337_kinship_terms';
import * as migration_20261110_063849_tell_the_wiki from './20261110_063849_tell_the_wiki';
import * as migration_20261110_070000_photos from './20261110_070000_photos';
import * as migration_20261110_084900_reimport from './20261110_084900_reimport';
import * as migration_20261214_042407_origin from './20261214_042407_origin';

export const migrations = [
  {
    up: migration_20261025_134534_initial.up,
    down: migration_20261025_134534_initial.down,
    name: '20261025_134534_initial',
  },
  {
    up: migration_20261025_140901_tree_proposals.up,
    down: migration_20261025_140901_tree_proposals.down,
    name: '20261025_140901_tree_proposals',
  },
  {
    up: migration_20261025_142733_article_search.up,
    down: migration_20261025_142733_article_search.down,
    name: '20261025_142733_article_search',
  },
  {
    up: migration_20261025_143337_kinship_terms.up,
    down: migration_20261025_143337_kinship_terms.down,
    name: '20261025_143337_kinship_terms',
  },
  {
    up: migration_20261110_063849_tell_the_wiki.up,
    down: migration_20261110_063849_tell_the_wiki.down,
    name: '20261110_063849_tell_the_wiki',
  },
  {
    up: migration_20261110_070000_photos.up,
    down: migration_20261110_070000_photos.down,
    name: '20261110_070000_photos',
  },
  {
    up: migration_20261110_084900_reimport.up,
    down: migration_20261110_084900_reimport.down,
    name: '20261110_084900_reimport',
  },
  {
    up: migration_20261214_042407_origin.up,
    down: migration_20261214_042407_origin.down,
    name: '20261214_042407_origin'
  },
];
