import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * The colours picked for a part's setup and frame rows (`parts.rowColors`, `RowColor`s): none for
 * every part, which then reads its old direction colours as a fallback.
 *
 * Rolling deploy: expand only. The previous release ignores the column and keeps reading and
 * writing `directionColors`; dropping that is the later contract migration that drops the old
 * draft columns.
 */
export class PartRowColors1797270471000 implements MigrationInterface {
  name = 'PartRowColors1797270471000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "parts" ADD COLUMN "rowColors" jsonb NOT NULL DEFAULT '[]'`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "parts" DROP COLUMN "rowColors"`)
  }
}
