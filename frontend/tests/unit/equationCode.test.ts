import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { expect, it, vi } from "vitest";
import { ref } from "vue";

import EquationCode from "@/components/equations/EquationCode.vue";
import { ReportIndexKey } from "@/report/context";
import { HIGHLIGHT_LIMIT } from "@/report/highlight";
import { ReportIndex } from "@/report/index";
import { router } from "@/router";
import { useReportStore } from "@/stores/report";

import { loadReport } from "./fixtures";

it("keeps a large plain source window numbered and reveals a late selected symbol", async () => {
  const index = new ReportIndex(loadReport("repressilator"));
  const pinia = createPinia();
  const request = vi.spyOn(useReportStore(pinia), "odeCode");
  const source = [
    "XIDS = [",
    '  "PX",',
    "]",
    ...Array.from({ length: 5000 }, () => "# untouched source ".repeat(3)),
    "def f_dxdt(t, x, p):",
    "  PX = x[0]",
    "  dx[0] = PX",
    "",
  ];
  const text = source.join("\n");
  expect(text.length).toBeGreaterThan(HIGHLIGHT_LIMIT);
  request.mockResolvedValue({ filename: "model.py", text });
  const path = "/examples/BIOMD0000000012";
  await router.push({ path, query: { view: "equations", code: "python" } });
  const wrapper = mount(EquationCode, {
    props: { format: "python", location: "./model.xml", index },
    global: {
      plugins: [router, pinia],
      provide: { [ReportIndexKey as symbol]: ref(index) },
    },
  });
  await flushPromises();

  const rows = () => wrapper.findAll('[data-testid="equation-code-line"]');
  expect(rows().length).toBeLessThan(100);
  expect(rows()[0]?.attributes("data-line")).toBe("1");
  const pk = "BIOMD0000000012/Species:PX";
  await router.push({ path, query: { view: "equations", code: "python", pk } });
  await flushPromises();

  const position = source.indexOf("  PX = x[0]") + 1;
  const lateRow = wrapper.get(`[data-line="${position}"]`);
  expect(lateRow.get('[data-testid="equation-code-line-number"]').attributes()).toMatchObject({
    "data-line-number": String(position),
    "aria-hidden": "true",
  });
  expect(lateRow.findAll(`[data-pk="${pk}"]`).map((part) => part.text())).toEqual(["PX", "x[0]"]);
  expect(rows().length).toBeLessThan(100);
  expect(request).toHaveBeenCalledTimes(1);
  wrapper.unmount();
});
