import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ForkAddUserRequestRules1798560000000 implements MigrationInterface {
  name = 'ForkAddUserRequestRules1798560000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "user_request_rules" ("userId" integer PRIMARY KEY NOT NULL, "profiles" text NOT NULL, CONSTRAINT "FK_user_request_rules_user" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "user_request_rules"`);
  }
}
