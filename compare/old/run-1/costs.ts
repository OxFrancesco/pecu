import { AddBar, Avatar, Button, Check, Empty, Form, Html, IconButton, List, Me, money, Num, Page, People, Row, Schema, Section, SelectField, Sheet, table, TextField, toNumber, Top, UiSchema } from "pecu"

const Costs = table("costs", { title: Schema.String, amount: Schema.Number, payer: Schema.String })
const Friends = table("friends", { name: Schema.String })
const Settlements = table("settlements", { from: Schema.String, to: Schema.String, amount: Schema.Number })

const Msg = UiSchema.TaggedEnum({
  ClickedAdd: {},
  ClosedAdd: {},
  UpdatedTitle: { value: Schema.String },
  UpdatedAmount: { value: Schema.String },
  UpdatedPayer: { value: Schema.String },
  SubmittedCost: {},
  UpdatedNewName: { value: Schema.String },
  SubmittedFriend: {},
  ClickedRemoveCost: { id: Schema.String },
  ClickedRemoveFriend: { id: Schema.String },
  SettledUp: { from: Schema.String, to: Schema.String, amount: Schema.Number },
  UndidSettlement: { id: Schema.String }
})

export default Html.component({
  name: "SkiWeekendPot",
  model: Schema.Struct({
    adding: Schema.Boolean,
    title: Schema.String,
    amount: Schema.String,
    payer: Schema.String,
    newName: Schema.String
  }),
  message: Msg,
  queries: {
    costs: Costs.live,
    friends: Friends.live,
    settlements: Settlements.live,
    me: Me.live,
    people: People.live
  }
}).make({
  init: () => ({ adding: false, title: "", amount: "", payer: "", newName: "" }),
  update: {
    ClickedAdd: ($) => $.evolve({ adding: true }),
    ClosedAdd: ($) => $.evolve({ adding: false }),
    UpdatedTitle: ($, { value }) => $.evolve({ title: value }),
    UpdatedAmount: ($, { value }) => $.evolve({ amount: value }),
    UpdatedPayer: ($, { value }) => $.evolve({ payer: value }),
    SubmittedCost: ($) => {
      const amount = toNumber($.model.amount)
      if ($.model.title.trim() === "" || !(amount > 0)) return $.model
      const me = Me.of($.queries.me)
      const payer = $.model.payer === "" ? me.id : $.model.payer
      // The sheet stays open: a weekend has more than one thing on the pot.
      return $.evolve({ title: "", amount: "" }).run(Costs.add({ title: $.model.title.trim(), amount, payer }))
    },
    UpdatedNewName: ($, { value }) => $.evolve({ newName: value }),
    SubmittedFriend: ($) =>
      $.model.newName.trim() === ""
        ? $.model
        : $.evolve({ newName: "" }).run(Friends.add({ name: $.model.newName.trim() })),
    ClickedRemoveCost: ($, { id }) => $.evolve({}).run(Costs.remove(id)),
    ClickedRemoveFriend: ($, { id }) => $.evolve({}).run(Friends.remove(id)),
    SettledUp: ($, { from, to, amount }) => $.evolve({}).run(Settlements.add({ from, to, amount })),
    UndidSettlement: ($, { id }) => $.evolve({}).run(Settlements.remove(id))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const costs = Costs.rows(h.queries.costs)
    const settlements = Settlements.rows(h.queries.settlements)
    const friends = Friends.rows(h.queries.friends)
    const people = People.of(h.queries.people)

    const participants: ReadonlyArray<{ key: string; name: string; friendId: string | undefined }> = [
      ...people.map((person) => ({ key: person.id, name: person.name, friendId: undefined as string | undefined })),
      ...friends.map((friend) => ({ key: "f:" + friend.id, name: friend.name, friendId: friend.id as string | undefined }))
    ]

    const nameOf = (key: string) => {
      const found = participants.find((person) => person.key === key)
      return found === undefined ? "Someone" : found.name
    }

    const total = costs.reduce((sum, cost) => sum + cost.amount, 0)
    const share = participants.length === 0 ? 0 : total / participants.length

    const balanceOf = (key: string) => {
      const paid = costs.filter((cost) => cost.payer === key).reduce((sum, cost) => sum + cost.amount, 0)
      const sent = settlements.filter((row) => row.from === key).reduce((sum, row) => sum + row.amount, 0)
      const got = settlements.filter((row) => row.to === key).reduce((sum, row) => sum + row.amount, 0)
      return paid - share + sent - got
    }
    const centsOf = (key: string) => Math.round(balanceOf(key) * 100)

    // Who owes whom, worked out greedily from what each person is still short or ahead.
    const debtors = participants
      .map((person) => ({ key: person.key, cents: centsOf(person.key) }))
      .filter((entry) => entry.cents < 0)
      .sort((a, b) => a.cents - b.cents)
    const creditors = participants
      .map((person) => ({ key: person.key, cents: centsOf(person.key) }))
      .filter((entry) => entry.cents > 0)
      .sort((a, b) => b.cents - a.cents)
    const transfers: Array<{ from: string; to: string; cents: number }> = []
    let di = 0
    let ci = 0
    while (di < debtors.length && ci < creditors.length) {
      const pay = Math.min(-debtors[di]!.cents, creditors[ci]!.cents)
      if (pay > 0) transfers.push({ from: debtors[di]!.key, to: creditors[ci]!.key, cents: pay })
      debtors[di]!.cents += pay
      creditors[ci]!.cents -= pay
      if (debtors[di]!.cents >= 0) di += 1
      if (creditors[ci]!.cents <= 0) ci += 1
    }
    transfers.sort((a, b) => {
      const aMine = a.from === me.id || a.to === me.id ? 0 : 1
      const bMine = b.from === me.id || b.to === me.id ? 0 : 1
      return aMine - bMine || b.cents - a.cents
    })

    const payTitle = (from: string, to: string) => {
      const fromName = from === me.id ? "You" : nameOf(from)
      const toName = to === me.id ? "you" : nameOf(to)
      const verb = from === me.id ? "pay" : "pays"
      return `${fromName} ${verb} ${toName}`
    }
    const paidTitle = (from: string, to: string) => {
      const fromName = from === me.id ? "You" : nameOf(from)
      const toName = to === me.id ? "you" : nameOf(to)
      return `${fromName} paid ${toName}`
    }

    const canRemove = (key: string) =>
      !costs.some((cost) => cost.payer === key) &&
      !settlements.some((row) => row.from === key || row.to === key)

    const myCents = centsOf(me.id)
    const topValue = myCents > 0 ? money(myCents / 100) : myCents < 0 ? money(-myCents / 100) : money(total)
    const topLabel = myCents > 0 ? "You are owed" : myCents < 0 ? "You owe" : "The trip so far"
    const topDetail = myCents === 0 ? "You are all square" : `The whole trip is ${money(total)}`

    const addButton = Button(h, { onPress: Msg.ClickedAdd() }).children("Add a cost")
    const payerValue = model.payer === "" ? me.id : model.payer

    return Page(h, {
      footer: costs.length === 0 ? undefined : [addButton],
      children: [
        costs.length === 0
          ? Empty(h, { art: "skis", text: "Add the first thing you paid for", action: [addButton] })
          : Top(h, { art: "snow-capped mountain", value: topValue, label: topLabel, detail: topDetail }),

        costs.length > 0 && participants.length > 1 && Section(h, {
          title: "Who pays whom",
          children: [
            transfers.length === 0
              ? Empty(h, { art: "confetti ball", text: "Everyone is square" })
              : List(h, {
                label: "Who pays whom",
                children: transfers.map((transfer) => Row(h, {
                  key: transfer.from + "/" + transfer.to,
                  title: payTitle(transfer.from, transfer.to),
                  trailing: [
                    Num(h, { value: money(transfer.cents / 100) }),
                    Check(h, {
                      label: "Mark as paid back",
                      checked: false,
                      onToggle: Msg.SettledUp({ from: transfer.from, to: transfer.to, amount: transfer.cents / 100 })
                    })
                  ]
                }))
              })
          ]
        }),

        costs.length > 0 && Section(h, {
          title: "What was paid",
          children: [
            List(h, {
              label: "What was paid",
              children: costs.map((cost) => Row(h, {
                key: cost.id,
                title: cost.title,
                detail: "Paid by " + (cost.payer === me.id ? "you" : nameOf(cost.payer)),
                trailing: [
                  Num(h, { value: money(cost.amount) }),
                  IconButton(h, {
                    icon: "trash",
                    label: "Remove " + cost.title,
                    variant: "destructive",
                    onPress: Msg.ClickedRemoveCost({ id: cost.id })
                  })
                ]
              }))
            })
          ]
        }),

        settlements.length > 0 && Section(h, {
          title: "Paid back",
          children: [
            List(h, {
              label: "Paid back",
              children: settlements.map((row) => Row(h, {
                key: row.id,
                title: paidTitle(row.from, row.to),
                trailing: [
                  Num(h, { value: money(row.amount) }),
                  IconButton(h, {
                    icon: "trash",
                    label: "Undo",
                    variant: "destructive",
                    onPress: Msg.UndidSettlement({ id: row.id })
                  })
                ]
              }))
            })
          ]
        }),

        (costs.length > 0 || participants.length > 1) && Section(h, {
          title: "Everyone",
          children: [
            List(h, {
              label: "Everyone",
              children: participants.map((person) => {
                const cents = centsOf(person.key)
                return Row(h, {
                  key: person.key,
                  title: person.key === me.id ? "You" : person.name,
                  detail: cents > 0 ? "Is owed" : cents < 0 ? "Owes" : "All square",
                  leading: [Avatar(h, { name: person.name })],
                  trailing: [
                    Num(h, { value: money(Math.abs(cents) / 100) }),
                    ...(person.friendId !== undefined && canRemove(person.key)
                      ? [IconButton(h, {
                        icon: "trash",
                        label: "Remove " + person.name,
                        variant: "destructive",
                        onPress: Msg.ClickedRemoveFriend({ id: person.friendId })
                      })]
                      : [])
                  ]
                })
              })
            }),
            AddBar(h, {
              label: "Add someone by name",
              value: model.newName,
              placeholder: "Name",
              button: "Add",
              onInput: ({ value }) => Msg.UpdatedNewName({ value }),
              onSubmit: Msg.SubmittedFriend()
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
                TextField(h, {
                  label: "What for",
                  value: model.title,
                  placeholder: "Petrol",
                  onInput: ({ value }) => Msg.UpdatedTitle({ value })
                }),
                TextField(h, {
                  label: "Amount",
                  kind: "money",
                  value: model.amount,
                  placeholder: "60.00",
                  onInput: ({ value }) => Msg.UpdatedAmount({ value })
                }),
                SelectField(h, {
                  label: "Who paid",
                  value: payerValue,
                  options: participants.map((person) => ({
                    value: person.key,
                    label: person.key === me.id ? "You" : person.name
                  })),
                  onPick: ({ value }) => Msg.UpdatedPayer({ value })
                }),
                Button(h, {
                  type: "submit",
                  disabled: model.title.trim() === "" || !(toNumber(model.amount) > 0)
                }).children("Add")
              ]
            })
          ]
        })
      ]
    })
  }
})
