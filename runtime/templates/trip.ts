import { AddBar, Avatar, Button, Check, Empty, Form, Html, IconButton, List, Me, money, Num, Page, People, Row, Schema, Section, SelectField, Sheet, Stepper, table, TextField, Top, toNumber, UiSchema } from "pecu"

// What someone should bring, one row each. Claims are one row per person per item.
const Items = table("items", { name: Schema.String })
const Claims = table("claims", { itemId: Schema.String, personId: Schema.String })

// One row per driver, keyed by their person id. seats is how many others can ride.
const Cars = table("cars", { seats: Schema.Number, from: Schema.String })

// A cost is split equally among everyone who joined. Paybacks record money already handed over.
const Expenses = table("expenses", { name: Schema.String, price: Schema.Number, paidBy: Schema.String })
const Paybacks = table("paybacks", { from: Schema.String, to: Schema.String, amount: Schema.Number })

const Msg = UiSchema.TaggedEnum({
  ClickedAddCost: {},
  ClosedAddCost: {},
  UpdatedCostName: { value: Schema.String },
  UpdatedCostPrice: { value: Schema.String },
  UpdatedCostPaidBy: { value: Schema.String },
  SubmittedCost: {},
  ClickedRemoveCost: { id: Schema.String },
  ClickedIAmDriving: {},
  ClickedEditMyCar: {},
  ClosedCarSheet: {},
  UpdatedCarSeats: { value: Schema.Number },
  UpdatedCarFrom: { value: Schema.String },
  SubmittedCar: {},
  ClickedRemoveMyCar: {},
  UpdatedItemDraft: { value: Schema.String },
  SubmittedItem: {},
  ToggledClaim: { itemId: Schema.String },
  ClickedRemoveItem: { id: Schema.String },
  ClickedPayback: { from: Schema.String, to: Schema.String, amount: Schema.Number },
  ClickedRemovePayback: { id: Schema.String }
})

export default Html.component({
  name: "WeekendTrip",
  model: Schema.Struct({
    addingCost: Schema.Boolean,
    costName: Schema.String,
    costPrice: Schema.String,
    costPaidBy: Schema.String,
    editingCar: Schema.Boolean,
    carSeats: Schema.Number,
    carFrom: Schema.String,
    itemDraft: Schema.String
  }),
  message: Msg,
  queries: {
    items: Items.live,
    claims: Claims.live,
    cars: Cars.live,
    expenses: Expenses.live,
    paybacks: Paybacks.live,
    me: Me.live,
    people: People.live
  }
}).make({
  init: () => ({
    addingCost: false,
    costName: "",
    costPrice: "",
    costPaidBy: "",
    editingCar: false,
    carSeats: 3,
    carFrom: "",
    itemDraft: ""
  }),
  update: {
    ClickedAddCost: ($) =>
      $.evolve({ addingCost: true, costName: "", costPrice: "", costPaidBy: Me.of($.queries.me).id }),
    ClosedAddCost: ($) => $.evolve({ addingCost: false }),
    UpdatedCostName: ($, { value }) => $.evolve({ costName: value }),
    UpdatedCostPrice: ($, { value }) => $.evolve({ costPrice: value }),
    UpdatedCostPaidBy: ($, { value }) => $.evolve({ costPaidBy: value }),
    SubmittedCost: ($) => {
      const name = $.model.costName.trim()
      const price = toNumber($.model.costPrice)
      if (name === "" || !(price > 0)) return $.model
      const myId = Me.of($.queries.me).id
      const paidBy = $.model.costPaidBy === "" ? myId : $.model.costPaidBy
      return $.evolve({ costName: "", costPrice: "", costPaidBy: myId }).run(Expenses.add({ name, price, paidBy }))
    },
    ClickedRemoveCost: ($, { id }) => $.evolve({}).run(Expenses.remove(id)),
    ClickedIAmDriving: ($) => $.evolve({ editingCar: true, carSeats: 3, carFrom: "" }),
    ClickedEditMyCar: ($) => {
      const myId = Me.of($.queries.me).id
      const mine = Cars.rows($.queries.cars).find((car) => car.by === myId)
      return $.evolve({ editingCar: true, carSeats: mine?.seats ?? 3, carFrom: mine?.from ?? "" })
    },
    ClosedCarSheet: ($) => $.evolve({ editingCar: false }),
    UpdatedCarSeats: ($, { value }) => $.evolve({ carSeats: value }),
    UpdatedCarFrom: ($, { value }) => $.evolve({ carFrom: value }),
    SubmittedCar: ($) => {
      const myId = Me.of($.queries.me).id
      return $.evolve({ editingCar: false }).run(Cars.put(myId, { seats: $.model.carSeats, from: $.model.carFrom.trim() }))
    },
    ClickedRemoveMyCar: ($) => {
      const myId = Me.of($.queries.me).id
      const mine = Cars.rows($.queries.cars).find((car) => car.by === myId)
      return mine === undefined ? $.model : $.evolve({}).run(Cars.remove(mine.id))
    },
    UpdatedItemDraft: ($, { value }) => $.evolve({ itemDraft: value }),
    SubmittedItem: ($) => {
      const name = $.model.itemDraft.trim()
      return name === "" ? $.model : $.evolve({ itemDraft: "" }).run(Items.add({ name }))
    },
    ToggledClaim: ($, { itemId }) => {
      const myId = Me.of($.queries.me).id
      const mine = Claims.rows($.queries.claims).find((claim) => claim.itemId === itemId && claim.personId === myId)
      return $.evolve({}).run(
        mine === undefined
          ? Claims.put(`${itemId}/${myId}`, { itemId, personId: myId })
          : Claims.remove(mine.id)
      )
    },
    ClickedRemoveItem: ($, { id }) => $.evolve({}).run(Items.remove(id)),
    // Counted, so that two people who press at once save one payment, and the same amount can be paid again later.
    ClickedPayback: ($, { from, to, amount }) => {
      const last = Paybacks.rows($.queries.paybacks).filter((payback) => payback.from === from && payback.to === to)
        .reduce((most, payback) => Math.max(most, Number(payback.id.split("/").at(-1))), 0)
      return $.evolve({}).run(Paybacks.put(`${from}/${to}/${last + 1}`, { from, to, amount }))
    },
    ClickedRemovePayback: ($, { id }) => $.evolve({}).run(Paybacks.remove(id))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const people = People.of(h.queries.people)
    const items = Items.rows(h.queries.items)
    const claims = Claims.rows(h.queries.claims)
    const cars = Cars.rows(h.queries.cars)
    const expenses = Expenses.rows(h.queries.expenses)
    const paybacks = Paybacks.rows(h.queries.paybacks)

    const nameOf = (id: string) => (id === me.id ? "You" : people.find((person) => person.id === id)?.name ?? "Someone")
    const payerText = (id: string) => (id === me.id ? "Paid by you" : `Paid by ${nameOf(id)}`)

    // Every cost is split equally among everyone who joined, and every payback moves money between two people.
    const total = expenses.reduce((sum, expense) => sum + expense.price, 0)
    const share = people.length > 0 ? total / people.length : 0
    const balance = (personId: string) => {
      const paid = expenses.filter((expense) => expense.paidBy === personId).reduce((sum, expense) => sum + expense.price, 0)
      const sent = paybacks.filter((payback) => payback.from === personId).reduce((sum, payback) => sum + payback.amount, 0)
      const received = paybacks.filter((payback) => payback.to === personId).reduce((sum, payback) => sum + payback.amount, 0)
      return paid + sent - received - share
    }
    const myBalance = balance(me.id)

    const debtors = people
      .map((person) => ({ id: person.id, left: -balance(person.id) }))
      .filter((debtor) => debtor.left > 0.005)
      .sort((a, b) => b.left - a.left)
    const creditors = people
      .map((person) => ({ id: person.id, left: balance(person.id) }))
      .filter((creditor) => creditor.left > 0.005)
      .sort((a, b) => b.left - a.left)
    const transfers: Array<{ from: string; to: string; amount: number }> = []
    let di = 0
    let ci = 0
    while (di < debtors.length && ci < creditors.length) {
      const debtor = debtors[di]!
      const creditor = creditors[ci]!
      const pay = Math.min(debtor.left, creditor.left)
      if (pay > 0.005) transfers.push({ from: debtor.id, to: creditor.id, amount: pay })
      debtor.left -= pay
      creditor.left -= pay
      if (debtor.left <= 0.005) di += 1
      if (creditor.left <= 0.005) ci += 1
    }

    const myCar = cars.find((car) => car.by === me.id)
    const drivers = [...cars].sort((a, b) => {
      if (a.by === me.id) return -1
      if (b.by === me.id) return 1
      return b.seats - a.seats
    })

    const noExpenses = expenses.length === 0
    // One Empty at a time: the first place that needs something comes first.
    const emptySlot: "costs" | "items" | "drivers" | "settled" | null = noExpenses
      ? "costs"
      : items.length === 0
        ? "items"
        : cars.length === 0
          ? "drivers"
          : transfers.length === 0
            ? "settled"
            : null

    const addCost = Button(h, { onPress: Msg.ClickedAddCost() }).children("Add a cost")
    const startDriving = Button(h, { variant: "secondary", size: "sm", onPress: Msg.ClickedIAmDriving() }).children("I'm driving")

    return Page(h, {
      footer: noExpenses ? undefined : [addCost],
      children: [
        !noExpenses && Top(h, {
          art: "money bag",
          label: myBalance < -0.005 ? "You owe" : myBalance > 0.005 ? "You're owed" : "You're square",
          value: money(Math.abs(myBalance) < 0.005 ? 0 : Math.abs(myBalance)),
          detail: `Shared costs come to ${money(total)}`
        }),
        !noExpenses && (transfers.length > 0 || emptySlot === "settled") && Section(h, {
          title: "Settle up",
          children: [
            emptySlot === "settled"
              ? Empty(h, { art: "party popper", text: "Everyone is square" })
              : List(h, {
                label: "Who pays whom",
                children: transfers.map((transfer) => Row(h, {
                  key: `${transfer.from}/${transfer.to}/${Math.round(transfer.amount * 100)}`,
                  title: transfer.from === me.id
                    ? `You pay ${nameOf(transfer.to)}`
                    : transfer.to === me.id
                      ? `${nameOf(transfer.from)} pays you`
                      : `${nameOf(transfer.from)} pays ${nameOf(transfer.to)}`,
                  trailing: [
                    Num(h, { value: money(transfer.amount) }),
                    Button(h, {
                      variant: "secondary",
                      size: "sm",
                      onPress: Msg.ClickedPayback({ from: transfer.from, to: transfer.to, amount: transfer.amount })
                    }).children("Paid")
                  ]
                }))
              })
          ]
        }),
        Section(h, {
          title: "Costs",
          children: [
            emptySlot === "costs"
              ? Empty(h, { art: "receipt", text: "Log the first shared cost", action: [addCost] })
              : expenses.length > 0
                ? List(h, {
                  label: "Shared costs",
                  children: expenses.map((expense) => Row(h, {
                    key: expense.id,
                    title: expense.name,
                    detail: payerText(expense.paidBy),
                    trailing: [
                      Num(h, { value: money(expense.price) }),
                      IconButton(h, {
                        icon: "trash",
                        label: `Remove ${expense.name}`,
                        variant: "destructive",
                        onPress: Msg.ClickedRemoveCost({ id: expense.id })
                      })
                    ]
                  }))
                })
                : null
          ]
        }),
        paybacks.length > 0 && Section(h, {
          title: "Paid back",
          children: [
            List(h, {
              label: "Paid back",
              children: paybacks.map((payback) => Row(h, {
                key: payback.id,
                title: `${nameOf(payback.from)} paid ${payback.to === me.id ? "you" : nameOf(payback.to)}`,
                trailing: [
                  Num(h, { value: money(payback.amount) }),
                  IconButton(h, { icon: "trash", label: `Remove ${money(payback.amount)} from ${nameOf(payback.from)}`, variant: "destructive", onPress: Msg.ClickedRemovePayback({ id: payback.id }) })
                ]
              }))
            })
          ]
        }),
        Section(h, {
          title: "Driving",
          action: myCar === undefined && emptySlot !== "drivers" ? [startDriving] : undefined,
          children: [
            emptySlot === "drivers"
              ? Empty(h, { art: "car", text: "Say who's driving", action: [startDriving] })
              : drivers.length > 0
                ? List(h, {
                  label: "Who's driving",
                  children: drivers.map((car) => {
                    const mine = car.by === me.id
                    const seats = car.seats === 1 ? "1 seat" : `${car.seats} seats`
                    return Row(h, {
                      key: car.id,
                      title: mine ? "You" : car.byName,
                      detail: car.from === "" ? seats : `${seats} from ${car.from}`,
                      leading: [Avatar(h, { name: car.byName })],
                      onPress: mine ? Msg.ClickedEditMyCar() : undefined,
                      trailing: mine
                        ? [IconButton(h, {
                          icon: "trash",
                          label: "Remove my car",
                          variant: "destructive",
                          onPress: Msg.ClickedRemoveMyCar()
                        })]
                        : undefined
                    })
                  })
                })
                : null
          ]
        }),
        Section(h, {
          title: "What to bring",
          children: [
            emptySlot === "items"
              ? Empty(h, { art: "backpack", text: "Add what someone should bring" })
              : items.length > 0
                ? List(h, {
                  label: "What to bring",
                  children: items.map((item) => {
                    const claimers = claims.filter((claim) => claim.itemId === item.id).map((claim) => claim.personId)
                    const names = claimers.map((id) => nameOf(id))
                    return Row(h, {
                      key: item.id,
                      title: item.name,
                      detail: names.length > 0 ? names.join(", ") : undefined,
                      leading: [Check(h, {
                        label: `I'm bringing ${item.name}`,
                        checked: claimers.includes(me.id),
                        onToggle: Msg.ToggledClaim({ itemId: item.id })
                      })],
                      trailing: [IconButton(h, {
                        icon: "trash",
                        label: `Remove ${item.name}`,
                        variant: "destructive",
                        onPress: Msg.ClickedRemoveItem({ id: item.id })
                      })]
                    })
                  })
                })
                : null,
            AddBar(h, {
              label: "Add something to bring",
              value: model.itemDraft,
              onInput: ({ value }) => Msg.UpdatedItemDraft({ value }),
              onSubmit: Msg.SubmittedItem(),
              button: "Add",
              placeholder: "Tent, charcoal, snacks"
            })
          ]
        }),
        Sheet(h, {
          key: "cost",
          open: model.addingCost,
          title: "Add a cost",
          onClose: Msg.ClosedAddCost(),
          children: [
            Form(h, {
              onSubmit: Msg.SubmittedCost(),
              children: [
                TextField(h, {
                  label: "What it was for",
                  value: model.costName,
                  placeholder: "Petrol, cabin, groceries",
                  onInput: ({ value }) => Msg.UpdatedCostName({ value })
                }),
                TextField(h, {
                  label: "Amount",
                  kind: "money",
                  value: model.costPrice,
                  placeholder: "45.00",
                  onInput: ({ value }) => Msg.UpdatedCostPrice({ value })
                }),
                SelectField(h, {
                  label: "Who paid",
                  value: model.costPaidBy === "" ? me.id : model.costPaidBy,
                  options: people.map((person) => ({ value: person.id, label: person.id === me.id ? "You" : person.name })),
                  onPick: ({ value }) => Msg.UpdatedCostPaidBy({ value })
                }),
                Button(h, {
                  type: "submit",
                  disabled: model.costName.trim() === "" || !(toNumber(model.costPrice) > 0)
                }).children("Add cost")
              ]
            })
          ]
        }),
        Sheet(h, {
          key: "car",
          open: model.editingCar,
          title: myCar === undefined ? "I'm driving" : "My car",
          onClose: Msg.ClosedCarSheet(),
          children: [
            Form(h, {
              onSubmit: Msg.SubmittedCar(),
              children: [
                Stepper(h, {
                  label: "Seats for others",
                  value: model.carSeats,
                  min: 1,
                  max: 8,
                  onChange: (value) => Msg.UpdatedCarSeats({ value })
                }),
                TextField(h, {
                  label: "Leaving from",
                  value: model.carFrom,
                  placeholder: "Lisbon",
                  onInput: ({ value }) => Msg.UpdatedCarFrom({ value })
                }),
                Button(h, { type: "submit" }).children(myCar === undefined ? "Add my car" : "Save my car")
              ]
            })
          ]
        })
      ]
    })
  }
})
