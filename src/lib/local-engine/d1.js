/**
 * موائم طبقة D1 فوق مشغّل SQLite محلي.
 *
 * يعطي مسارات الخادم (worker/index.js) العقد نفسه الذي تراه في Cloudflare:
 * prepare/bind/first/all/run/batch، بلا أي تغيير في الاستعلامات.
 */

class DeviceStatement {
  constructor(database, sql, params = []) {
    this.database = database;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new DeviceStatement(this.database, this.sql, params);
  }

  async first(column) {
    const row = await this.database.driver.get(this.sql, this.params);
    if (!row) return null;
    if (column) return row[column] ?? null;
    return row;
  }

  async all() {
    const results = await this.database.driver.all(this.sql, this.params);
    return { success: true, results, meta: {} };
  }

  async run() {
    const info = await this.database.driver.run(this.sql, this.params);
    return {
      success: true,
      meta: { changes: info.changes, last_row_id: info.lastInsertRowid },
    };
  }
}

export class LocalD1Adapter {
  constructor(driver) {
    if (!driver) throw new Error('مشغّل SQLite مطلوب');
    this.driver = driver;
  }

  prepare(sql) {
    return new DeviceStatement(this, sql);
  }

  /** دفعة داخل معاملة واحدة مثل D1 تمامًا */
  async batch(statements) {
    return this.driver.transaction(async () => {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    });
  }

  async exec(sql) {
    return this.driver.exec(sql);
  }
}

export const createD1Adapter = (driver) => new LocalD1Adapter(driver);
