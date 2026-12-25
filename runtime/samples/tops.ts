// The top of an app with short and long words, and rows with bars, for looking at: bun scripts/look.ts runtime/samples/tops.ts tops 900
import { Html, Page, Schema, Top, Section, List, Row, Num, UiSchema } from "pecu"
const Msg = UiSchema.TaggedEnum({ Never: {} })
export default Html.component({ name: "Tops", model: Schema.Struct({ x: Schema.Number }), message: Msg }).make({
  init: () => ({ x: 0 }), update: { Never: ($) => $.model },
  view: (h) => Page(h, { children: [
    Top(h, { value: "€7.00", label: "You owe", detail: "The bill is €25.00", art: "receipt" }),
    Top(h, { value: "€12,480.50", label: "You are owed", detail: "€300.00 is nobody's yet", art: "money bag" }),
    Top(h, { value: "Bartholomew Featherstone-Haugh", label: "leads with 3 wins and a difference of 12", art: "trophy" }),
    Top(h, { value: "Take the bins out, water the plants, hoover", label: "This week you have", detail: "Until Sunday", art: "broom" }),
    Section(h, { title: "Votes", children: [List(h, { label: "Votes", children: [["Lisbon", 3], ["Sardinia", 1], ["Krakow", 0]].map(([name, n]) => Row(h, { key: String(name), title: String(name), bar: { value: Number(n), max: 4 }, trailing: [Num(h, { value: Number(n) })] })) })] })
  ] })
})
