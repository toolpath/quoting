import 'reflect-metadata'
import '../env'
import { AppDataSource } from './data-source'
import { exitOnFailure, migrate, revertAsked } from './migrate-command'

/*
  Migration entrypoint, run by `pnpm migrate` and by whatever runs migrations on deploy.

  `revert` as the first argument rolls the most recent migration back; anything else applies
  what is pending.
*/
exitOnFailure(migrate(AppDataSource, { revert: revertAsked() }))
