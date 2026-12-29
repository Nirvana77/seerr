import { User } from '@server/entity/User';
import type { ProfileRule } from '@server/interfaces/api/requestRulesInterfaces';
import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';

/**
 * Fork (Nirvana77/seerr): limits on what a user may request. Its own table, because
 * upstream's SQLite migrations rebuild their tables from a fixed column list and
 * would drop a column we add to them.
 */
@Entity()
export class UserRequestRules {
  @PrimaryColumn()
  public userId: number;

  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  public user: User;

  /** Servers without an entry use the default for all users (settings.main) */
  @Column({ type: 'simple-json' })
  public profiles: ProfileRule[];

  constructor(init?: Partial<UserRequestRules>) {
    Object.assign(this, init);
  }
}
