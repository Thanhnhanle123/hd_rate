export function createCustomerModel ({ one, q }) {
  return {
    async list ({ userId, page, size, search, status, period }) {
      const args = [userId, `%${search}%`]
      let where =
        ' where user_id=$1 and (lower(name) like $2 or lower(phone) like $2 or lower(contract_code) like $2 or lower(pos) like $2)'
      if (status) {
        args.push(status)
        where += ' and status=$' + args.length
      }
      if (period) {
        args.push(period + '%')
        where += ' and contact_date like $' + args.length
      }
      const count = await one(
        'select count(*) n from admin.customers' + where,
        args
      )
      const result = await q(
        'select * from admin.customers' +
          where +
          ' order by id desc limit $' +
          (args.length + 1) +
          ' offset $' +
          (args.length + 2),
        [...args, size, (page - 1) * size]
      )
      return { rows: result.rows, total: Number(count.n) }
    },

    create (userId, values, createdAt) {
      return one(
        'insert into admin.customers(user_id,name,phone,pos,product,status,loan,contact_date,disbursed_date,contract_code,followup_date,note,bonus_group,tenor,insured,holiday,payment_day,paid_periods,created_at,updated_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,0,$18,$19) returning id',
        [userId, ...values, createdAt, createdAt]
      )
    },

    getById (customerId, userId) {
      return one(
        'select * from admin.customers where id=$1 and user_id=$2',
        [customerId, userId]
      )
    },

    getStatus (customerId, userId) {
      return one(
        'select status from admin.customers where id=$1 and user_id=$2',
        [customerId, userId]
      )
    },

    update (customerId, userId, values, updatedAt) {
      return q(
        'update admin.customers set name=$1,phone=$2,pos=$3,product=$4,status=$5,loan=$6,contact_date=$7,disbursed_date=$8,contract_code=$9,followup_date=$10,note=$11,bonus_group=$12,tenor=$13,insured=$14,holiday=$15,payment_day=$16,paid_periods=0,updated_at=$17 where id=$18 and user_id=$19',
        [...values, updatedAt, customerId, userId]
      )
    },

    remove (customerId, userId) {
      return q('delete from admin.customers where id=$1 and user_id=$2', [
        customerId,
        userId
      ])
    },

    async dashboard (userId, period, currentDate) {
      const [contact, sales, target, recent, due] = await Promise.all([
        q(
          'select status,count(*) n from admin.customers where user_id=$1 and contact_date like $2 group by status',
          [userId, period + '%']
        ),
        q(
          "select product,sum(loan) amount,count(*) n from admin.customers where user_id=$1 and status='Đã giải ngân' and disbursed_date like $2 group by product",
          [userId, period + '%']
        ),
        one('select mc,dl from admin.targets where user_id=$1 and month=$2', [
          userId,
          period
        ]),
        q(
          'select id,name,product,status,loan,contact_date from admin.customers where user_id=$1 order by id desc limit 5',
          [userId]
        ),
        one(
          "select count(*) n from admin.customers where user_id=$1 and followup_date<=$2 and status not in ('Đã giải ngân','Không duyệt')",
          [userId, currentDate]
        )
      ])
      return {
        contact: contact.rows,
        sales: sales.rows,
        target: target || { mc: 0, dl: 0 },
        recent: recent.rows,
        due: Number(due.n)
      }
    },

    saveTarget (userId, period, values) {
      return q(
        'insert into admin.targets(user_id,month,mc,dl,mc_pr3,mc_pr6,mc_pr3_na,mc_pr6_na,dl_pr3,dl_pr6,dl_pr3_na,dl_pr6_na) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict(user_id,month) do update set mc=excluded.mc,dl=excluded.dl,mc_pr3=excluded.mc_pr3,mc_pr6=excluded.mc_pr6,mc_pr3_na=excluded.mc_pr3_na,mc_pr6_na=excluded.mc_pr6_na,dl_pr3=excluded.dl_pr3,dl_pr6=excluded.dl_pr6,dl_pr3_na=excluded.dl_pr3_na,dl_pr6_na=excluded.dl_pr6_na',
        [userId, period, ...values]
      )
    }
  }
}
