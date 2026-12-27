import { AddBar, Avatar, Button, Check, Empty, Form, Html, IconButton, List, Me, money, Num, Page, People, Row, Schema, Section, SelectField, Sheet, table, TextField, Top, toNumber, UiSchema } from "pecu"

const Friends = table("friends", { name: Schema.String })
const Costs = table("costs", { name: Schema.String, amount: Schema.Number, payerKey: Schema.String })
const Settled = table("settled", { fromKey: Schema.String, toKey: Schema.String, amount: Schema.Number })

const Msg = UiSchema.TaggedEnum({
  ClickedAdd: {},
  ClosedAdd: {},
  UpdatedName: { value: Schema.String },
  UpdatedAmount: { value: Schema.String },
  PickedPayer: { value: Schema.String },
  SubmittedCost: {},
  ClickedRemoveCost: { id: Schema.String },
  ToggledSettle: { fromKey: Schema.String, toKey: Schema.String, amount: Schema.Number },
  UpdatedFriendName: { value: Schema.String },
  SubmittedFriend: {},
  ClickedRemoveFriend: { id: Schema.String }
})

export default Html.component({
  name: "SkiWeekendSplit",
  model: Schema.Struct({
    adding: Schema.Boolean,
    name: Schema.String,
    amount: Schema.String,
    payerKey: Schema.String,
    newFriend: Schema.String
  }),
  message: Msg,
  queries: {
    costs: Costs.live,
    settled: Settled.live,
    friends: Friends.live,
    people: People.live,
    me: Me.live
  }
}).make({
  init: () => ({ adding: false, name: "", amount: "", payerKey: "", newFriend: "" }),
  update: {
    ClickedAdd: ($) => $.evolve({ adding: true, payerKey: "p:" + Me.of($.queries.me).id }),
    ClosedAdd: ($) => $.evolve({ adding: false }),
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    UpdatedAmount: ($, { value }) => $.evolve({ amount: value }),
    PickedPayer: ($, { value }) => $.evolve({ payerKey: value }),
    SubmittedCost: ($) => {
      const name = $.model.name.trim()
      const amount = toNumber($.model.amount)
      if (name === "" || !(amount > 0)) return $.model
      const payerKey = $.model.payerKey === "" ? "p:" + Me.of($.queries.me).id : $.model.payerKey
      return $.evolve({ name: "", amount: "" }).run(Costs.add({ name, amount, payerKey }))
    },
    ClickedRemoveCost: ($, { id }) => $.evolve({}).run(Costs.remove(id)),
    ToggledSettle: ($, { fromKey, toKey, amount }) => {
      const existing = Settled.rows($.queries.settled).find((row) => row.fromKey === fromKey && row.toKey === toKey)
      return $.evolve({}).run(
        existing === undefined
          ? Settled.put(fromKey + "/" + toKey, { fromKey, toKey, amount })
          : Settled.remove(existing.id)
      )
    },
    UpdatedFriendName: ($, { value }) => $.evolve({ newFriend: value }),
    SubmittedFriend: ($) => {
      const name = $.model.newFriend.trim()
      return name === "" ? $.model : $.evolve({ newFriend: "" }).run(Friends.add({ name }))
    },
    ClickedRemoveFriend: ($, { id }) => $.evolve({}).run(Friends.remove(id))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const costs = Costs.rows(h.queries.costs)
    const settled = Settled.rows(h.queries.settled)
    const friends = Friends.rows(h.queries.friends)
    const people = People.of(h.queries.people)

    const participants = [
      ...people.map((p) => ({ key: "p:" + p.id, name: p.name, isMe: p.id === me.id, friendId: "" })),
      ...friends.map((f) => ({ key: "m:" + f.id, name: f.name, isMe: false, friendId: f.id }))
    ]
    const nameOf = (key: string) => {
      const found = participants.find((p) => p.key === key)
      return found === undefined ? "Someone" : found.isMe ? "You" : found.name
    }
    const myKey = "p:" + me.id

    const total = costs.reduce((sum, cost) => sum + cost.amount, 0)
    const balances = new Map<string, number>()
    for (const p of participants) balances.set(p.key, 0)
    for (const cost of costs) {
      const share = participants.length === 0 ? 0 : cost.amount / participants.length
      if (balances.has(cost.payerKey)) balances.set(cost.payerKey, (balances.get(cost.payerKey) ?? 0) + cost.amount)
      for (const p of participants) balances.set(p.key, (balances.get(p.key) ?? 0) - share)
    }
    for (const row of settled) {
      if (balances.has(row.fromKey)) balances.set(row.fromKey, (balances.get(row.fromKey) ?? 0) + row.amount)
      if (balances.has(row.toKey)) balances.set(row.toKey, (balances.get(row.toKey) ?? 0) - row.amount)
    }

    const debt = participants
      .filter((p) => (balances.get(p.key) ?? 0) < -0.005)
      .map((p) => ({ key: p.key, amount: -(balances.get(p.key) ?? 0) }))
      .sort((a, b) => b.amount - a.amount)
    const credit = participants
      .filter((p) => (balances.get(p.key) ?? 0) > 0.005)
      .map((p) => ({ key: p.key, amount: balances.get(p.key) ?? 0 }))
      .sort((a, b) => b.amount - a.amount)
    const transfers: Array<{ fromKey: string; toKey: string; amount: number }> = []
    let di = 0
    let ci = 0
    while (di < debt.length && ci < credit.length) {
      const debtor = debt[di]!
      const creditor = credit[ci]!
      const amount = Math.min(debtor.amount, creditor.amount)
      if (amount > 0.005) transfers.push({ fromKey: debtor.key, toKey: creditor.key, amount })
      debtor.amount -= amount
      creditor.amount -= amount
      if (debtor.amount < 0.005) di += 1
      if (creditor.amount < 0.005) ci += 1
    }

    const myBalance = balances.get(myKey) ?? 0
    const signed = (value: number) => (value > 0.005 ? "+" : value < -0.005 ? "-" : "") + money(Math.abs(value))
    const paidBy = (key: string) => costs.filter((cost) => cost.payerKey === key).reduce((sum, cost) => sum + cost.amount, 0)

    const addCost = Button(h, { onPress: Msg.ClickedAdd() }).children("Add a cost")

    return Page(h, {
      footer: costs.length === 0 ? undefined : [addCost],
      children: [
        costs.length > 0 && Top(h, {
          art: "snow-capped mountain",
          label: myBalance < -0.005 ? "You owe" : myBalance > 0.005 ? "You are owed" : "All square",
          value: money(Math.abs(myBalance)),
          detail: `Paid in total ${money(total)}`
        }),
        costs.length === 0
          ? Empty(h, { art: "receipt", text: "Add what you paid first", action: [addCost] })
          : Section(h, {
            title: "Who owes whom",
            children: [
              List(h, {
                label: "Who owes whom",
                children: [
                  ...transfers.map((transfer) =>
                    Row(h, {
                      key: "t:" + transfer.fromKey + "/" + transfer.toKey,
                      title: `${nameOf(transfer.fromKey)} owes ${nameOf(transfer.toKey)}`,
                      leading: [
                        Check(h, {
                          label: `Mark ${nameOf(transfer.fromKey)} paying ${nameOf(transfer.toKey)} as done`,
                          checked: false,
                          onToggle: Msg.ToggledSettle({ fromKey: transfer.fromKey, toKey: transfer.toKey, amount: transfer.amount })
                        })
                      ],
                      trailing: [Num(h, { value: money(transfer.amount) })]
                    })
                  ),
                  ...(transfers.length === 0
                    ? [
                      Row(h, {
                        key: "square",
                        title: "All square",
                        detail: "Nobody owes anything"
                      })
                    ]
                    : [])
                ]
              })
            ]
          }),
        costs.length > 0 && settled.length > 0 && Section(h, {
          title: "Paid back",
          children: [
            List(h, {
              label: "Paid back",
              children: settled.map((row) =>
                Row(h, {
                  key: "s:" + row.id,
                  title: `${nameOf(row.fromKey)} paid ${nameOf(row.toKey)}`,
                  done: true,
                  leading: [
                    Check(h, {
                      label: `Undo ${nameOf(row.fromKey)} paying ${nameOf(row.toKey)}`,
                      checked: true,
                      onToggle: Msg.ToggledSettle({ fromKey: row.fromKey, toKey: row.toKey, amount: row.amount })
                    })
                  ],
                  trailing: [Num(h, { value: money(row.amount) })]
                })
              )
            })
          ]
        }),
        costs.length > 0 && Section(h, {
          title: "What everyone paid",
          children: [
            List(h, {
              label: "What everyone paid",
              children: costs.map((cost) =>
                Row(h, {
                  key: cost.id,
                  title: cost.name,
                  detail: `Paid by ${nameOf(cost.payerKey)}`,
                  trailing: [
                    Num(h, { value: money(cost.amount) }),
                    IconButton(h, {
                      icon: "trash",
                      label: `Remove ${cost.name}`,
                      variant: "destructive",
                      onPress: Msg.ClickedRemoveCost({ id: cost.id })
                    })
                  ]
                })
              )
            })
          ]
        }),
        Section(h, {
          title: "Everyone",
          children: [
            List(h, {
              label: "Everyone",
              children: participants.map((p) => {
                const paid = paidBy(p.key)
                const canRemove = p.friendId !== "" && !costs.some((cost) => cost.payerKey === p.key)
                return Row(h, {
                  key: p.key,
                  title: p.isMe ? "You" : p.name,
                  detail: paid > 0 ? `Paid ${money(paid)}` : undefined,
                  leading: [Avatar(h, { name: p.isMe ? me.name : p.name })],
                  trailing: [
                    Num(h, { value: signed(balances.get(p.key) ?? 0) }),
                    ...(canRemove
                      ? [
                        IconButton(h, {
                          icon: "trash",
                          label: `Remove ${p.name}`,
                          variant: "destructive",
                          onPress: Msg.ClickedRemoveFriend({ id: p.friendId })
                        })
                      ]
                      : [])
                  ]
                })
              })
            }),
            AddBar(h, {
              label: "Add a friend",
              value: model.newFriend,
              onInput: ({ value }) => Msg.UpdatedFriendName({ value }),
              onSubmit: Msg.SubmittedFriend(),
              button: "Add",
              placeholder: "Another friend's name"
            })
          ]
        }),
        Sheet(h, {
          open: model.adding,
          title: "Add a cost",
          onClose: Msg.ClosedAdd(),
          children: [
            Form(h, {
              onSubmit: Msg.SubmittedCost(),
              children: [
                TextField(h, { label: "What for", value: model.name, placeholder: "Petrol, groceries", onInput: ({ value }) => Msg.UpdatedName({ value }) }),
                TextField(h, { label: "Amount", kind: "money", value: model.amount, placeholder: "45.00", onInput: ({ value }) => Msg.UpdatedAmount({ value }) }),
                SelectField(h, {
                  label: "Who paid",
                  value: model.payerKey === "" ? myKey : model.payerKey,
                  options: participants.map((p) => ({ value: p.key, label: p.isMe ? "You" : p.name })),
                  onPick: ({ value }) => Msg.PickedPayer({ value })
                }),
                Button(h, { type: "submit", disabled: model.name.trim() === "" || !(toNumber(model.amount) > 0) }).children("Add")
              ]
            })
          ]
        })
      ]
    })
  }
})
