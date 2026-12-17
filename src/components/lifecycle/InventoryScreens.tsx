import { cn } from "@/lib/utils";
import {
  ActionButton,
  Card,
  Glyph,
  PageTitle,
  RowAction,
  SearchField,
  SelectCheck,
  StatusPill,
  TileIcon,
} from "./primitives";
import type {
  InventoryDeskView,
  InventoryFilters,
  InventoryRow,
  PrintWorkbenchView,
  SelectionSummary,
  ShowroomHeaderView,
} from "./types";

/**
 * Production wiring for the inventory desks. Fixtures pass nothing and render
 * the approved static markup; live routes pass handlers and real state.
 */
export interface DeskInteraction {
  query: string;
  onQuery(next: string): void;
  condition: { value: string; options: { value: string; label: string }[]; onChange(next: string): void };
  status: { value: string; options: { value: string; label: string }[]; onChange(next: string): void };
  isSelected(id: string): boolean;
  onToggle(id: string): void;
  pageAllSelected: boolean;
  onTogglePage(next: boolean): void;
  onRowAction(id: string): void;
  onClear(): void;
  onReview(): void;
  /** Shown instead of the table: loading, empty, failed or unauthorized. */
  placeholder?: { tone: "info" | "alert"; title: string; detail?: string } | null;
}

const SELECT = "rounded-[8px] border border-[#d3dad4] bg-white px-[13px] py-[8px] text-[15px] font-bold max-lg:min-h-11";

function FilterSelect({ id, label, control }: { id: string; label: string; control: DeskInteraction["condition"] }) {
  return (
    <>
      <label className="sr-only" htmlFor={id}>{label}</label>
      <select id={id} value={control.value} onChange={(e) => control.onChange(e.target.value)} className={SELECT}>
        {control.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </>
  );
}

function FilterBar({ filters, hideStatus = false, live }: { filters: InventoryFilters; hideStatus?: boolean; live?: DeskInteraction }) {
  if (live) {
    return (
      <div className="flex flex-wrap gap-[9px] border-b border-[#e4e9e3] px-[13px] py-[12px]">
        <SearchField placeholder={filters.searchPlaceholder} value={live.query} onChange={live.onQuery} />
        <FilterSelect id="desk-condition" label="Condition" control={live.condition} />
        {!hideStatus && <FilterSelect id="desk-status" label="Status" control={live.status} />}
      </div>
    );
  }
  return (
    <div className="flex gap-[9px] border-b border-[#e4e9e3] px-[13px] py-[12px]">
      <SearchField placeholder={filters.searchPlaceholder} />
      <ActionButton>{filters.conditionLabel} {"\u25BE"}</ActionButton>
      {!hideStatus && <ActionButton>{filters.statusLabel} {"\u25BE"}</ActionButton>}
    </div>
  );
}

function SelectionBar({ selection, className, live }: { selection: SelectionSummary; className?: string; live?: DeskInteraction }) {
  return (
    <div className={cn("flex items-center justify-between bg-[#eaf0ff] px-[13px] py-[10px]", className)}>
      <div>
        <strong>{selection.selectedLabel}</strong>
        <small className="mt-[1px] block text-[12px] text-[#596a80]">{selection.breakdown}</small>
      </div>
      <div className="flex gap-[8px]">
        <ActionButton onClick={live?.onClear}>{selection.clearLabel}</ActionButton>
        <ActionButton variant="primary" glyph="tag" onClick={live?.onReview}>
          {selection.reviewLabel}
        </ActionButton>
      </div>
    </div>
  );
}

const TH = "bg-[#f6f6f3] px-[12px] py-[10px] text-[11px] font-bold uppercase tracking-[0.5px] text-[#596a80]";

function VehicleTable({ rows, withAction, tight, live }: { rows: InventoryRow[]; withAction: boolean; tight?: boolean; live?: DeskInteraction }) {
  if (live?.placeholder) {
    return (
      <div role={live.placeholder.tone === "alert" ? "alert" : "status"} aria-live="polite" className="px-4 py-6 text-[15px]">
        <strong className="block">{live.placeholder.title}</strong>
        {live.placeholder.detail && <span className="text-[#596a80]">{live.placeholder.detail}</span>}
      </div>
    );
  }
  const cell = cn("border-b border-[#e4e9e3] px-[12px]", tight ? "py-[8px]" : "py-[10px]");
  return (
    <table aria-label="Selected vehicles" className="w-full border-collapse text-left">
      <thead>
        <tr>
          <th scope="col" className={cn(TH, "w-[48px] pl-[15px]")}>
            {live ? (
              <SelectCheck width={13} height={12} label="Select this page" checked={live.pageAllSelected} onChange={live.onTogglePage} />
            ) : (
              <SelectCheck width={13} height={12} />
            )}
          </th>
          <th scope="col" className={TH}>Vehicle</th>
          <th scope="col" className={TH}>Stock / VIN</th>
          <th scope="col" className={TH}>Addendum status</th>
          {withAction && <th scope="col" className={TH}>Next action</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className={cn(row.current && "bg-[#eaf0ff]")}>
            <td className={cn(cell, "w-[48px] pl-[15px]")}>
              {live ? (
                <SelectCheck width={12} height={12} checked={live.isSelected(row.id)} label={`Select ${row.stock} ${row.vehicle}`} onChange={() => live.onToggle(row.id)} />
              ) : (
                <SelectCheck width={12} height={12} />
              )}
            </td>
            <td className={cell}>
              <strong className="font-bold">{row.vehicle}</strong>
              <small className="mt-[1px] block text-[12px] text-[#596a80]">{row.detail}</small>
            </td>
            <td className={cell}>
              <strong className="font-bold">{row.stock}</strong>
              <small className="mt-[1px] block text-[12px] text-[#596a80]">{row.vinTail}</small>
            </td>
            <td className={cell}>
              <StatusPill status={row.status} />
            </td>
            {withAction && (
              <td className={cell}>
                <RowAction glyph={row.action.glyph} onClick={live ? () => live.onRowAction(row.id) : undefined}>{row.action.label}</RowAction>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TableFooter({ left, right }: { left: string; right: string }) {
  return (
    <div className="flex justify-between px-[14px] py-[11px] text-[12px] text-[#596a80]">
      <span>{left}</span>
      <span>{right}</span>
    </div>
  );
}

export function InventoryDeskScreen({ view, live }: { view: InventoryDeskView; live?: DeskInteraction }) {
  return (
    <div className="px-[28px] pb-[25px] pt-[25px]">
      <PageTitle title={view.title} subtitle={view.subtitle} glyph="car" />
      <Card aria-label="Inventory desk">
        <FilterBar filters={view.filters} live={live} />
        <SelectionBar selection={view.selection} className="border-b border-[#d6dfeb]" live={live} />
        <VehicleTable rows={view.rows} withAction live={live} />
        <TableFooter left={view.footerLeft} right={view.footerRight} />
      </Card>
    </div>
  );
}

export function ShowroomHeaderScreen({ view, live }: { view: ShowroomHeaderView; live?: DeskInteraction }) {
  return (
    <div className="px-[28px] pb-[25px] pt-[25px]">
      <PageTitle title={view.title} subtitle={view.subtitle} glyph="car" photo={{ photo: "showroom", height: 152 }} />
      <div className="mb-[13px] grid grid-cols-3 gap-[13px]">
        {view.metrics.map((metric) => (
          <div
            key={metric.label}
            className="flex items-center gap-[10px] rounded-[10px] border border-[#d3dad4] bg-white px-[13px] py-[10px] shadow-[0_3px_8px_#1b2b3b08]"
          >
            <TileIcon glyph={metric.glyph} size={44} glyphSize={24} />
            <div>
              <strong>{metric.label}</strong>
              <p className="m-0 mt-0 text-[11px] text-[#596a80]">{metric.caption}</p>
            </div>
            <b className="ml-auto text-[24px] text-[#1d46ae]">{metric.value}</b>
          </div>
        ))}
      </div>
      <Card aria-label="Showroom inventory">
        <FilterBar filters={view.filters} live={live} />
        <VehicleTable rows={view.rows} withAction tight live={live} />
        <SelectionBar selection={view.selection} className="border-t border-[#d6dfeb]" live={live} />
      </Card>
    </div>
  );
}

export function PrintWorkbenchScreen({ view }: { view: PrintWorkbenchView }) {
  return (
    <div className="px-[28px] pb-[25px] pt-[25px]">
      <PageTitle title={view.title} subtitle={view.subtitle} glyph="printer" />
      <div className="grid grid-cols-[minmax(0,1.73fr)_minmax(0,1fr)] items-start gap-[14px]">
        <Card aria-label={view.listTitle}>
          <div className="flex justify-between gap-[8px] border-b border-[#e4e9e3] p-[14px]">
            <strong>{view.listTitle}</strong>
            <span className="text-[13px] text-[#596a80]">{view.listCount}</span>
          </div>
          <FilterBar filters={view.filters} hideStatus />
          <VehicleTable rows={view.rows} withAction={false} />
          <TableFooter left={view.footerLeft} right={view.footerRight} />
        </Card>
        <Card aria-label={view.paneTitle} className="p-[14px]">
          <div className="mb-[12px] flex items-center gap-[8px]">
            <TileIcon glyph="printer" size={41} glyphSize={23} />
            <div>
              <strong>{view.paneTitle}</strong>
              <p className="m-0 mt-0 text-[11px] text-[#596a80]">{view.paneCaption}</p>
            </div>
            <StatusPill status={view.paneStatus} className="ml-auto" />
          </div>
          <div className="rounded-[6px] border border-b-[#d6dfea] border-l-[#d6dfea] border-r-[#d6dfea] border-t-[5px] border-t-[#162638] bg-white p-[15px] shadow-[0_3px_13px_#1b2b3b10]">
            <div className="text-[13px] font-[800] tracking-[0.6px]">{view.preview.brand}</div>
            <p className="mb-[10px] mt-[4px] text-[11px] text-[#596a80]">{view.preview.kind}</p>
            <h3 className="m-0 mb-[8px] text-[16px] font-bold">{view.preview.vehicle}</h3>
            {view.preview.fields.map((field) => (
              <div
                key={field.label}
                className={cn("flex justify-between gap-[8px] border-t border-[#e4e9e3] py-[8px] text-[13px]", field.total && "font-[760]")}
              >
                <span>{field.label}</span>
                <strong>{field.value}</strong>
              </div>
            ))}
          </div>
          <div className="mt-[12px] flex items-start gap-[8px] rounded-[7px] bg-[#fff4d8] p-[9px] text-[#946000]">
            <Glyph name="warning" width={19} />
            <div>
              <strong>{view.attention.heading}</strong>
              {view.attention.items.map((item) => (
                <small key={item.text} className="mt-[4px] flex items-center gap-[5px] text-[11px] text-[#946000]">
                  <Glyph name={item.glyph} width={13} />
                  {item.text}
                </small>
              ))}
            </div>
          </div>
          <ActionButton variant="primary" glyph="printer" className="mt-[12px] w-full">
            {view.printLabel}
          </ActionButton>
        </Card>
      </div>
    </div>
  );
}
