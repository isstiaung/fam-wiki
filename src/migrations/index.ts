import * as migration_20261025_134534_initial from './20261025_134534_initial';
import * as migration_20261025_140901_tree_proposals from './20261025_140901_tree_proposals';
import * as migration_20261025_142733_article_search from './20261025_142733_article_search';
import * as migration_20261025_143337_kinship_terms from './20261025_143337_kinship_terms';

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
    name: '20261025_143337_kinship_terms'
  },
];
