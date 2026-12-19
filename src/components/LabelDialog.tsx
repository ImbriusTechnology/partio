// Printing labels for parts or locations: choose the label stock and what goes on it, see a preview, then
// print, open or save the PDF. The choices are remembered for next time.
import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_OPTIONS, labelsPdf, labelsPerSheet, labelsPreview, locationLabelData, pageCount, partLabelData, presetById, presetsFor,
  type LabelData, type LabelKind, type LabelOptions,
} from '../lib/labels.ts';
import { openPdf, printPdf, printerFor, savePdf } from '../lib/print.ts';
import { getSetting, setSetting } from '../lib/reference.ts';
import { Field, Modal, Select, num, useAction, useLoad, useToast } from './ui.tsx';

const PRESET_SETTING: Record<LabelKind, string> = { part: 'label_preset_part', location: 'label_preset_location' };

export function LabelDialog({ kind, ids, title, onClose }: { kind: LabelKind; ids: number[]; title?: string; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const presets = presetsFor(kind);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [opts, setOpts] = useState<LabelOptions>(DEFAULT_OPTIONS);
  const [andBelow, setAndBelow] = useState(false);
  const [copies, setCopies] = useState('1');
  const [skip, setSkip] = useState('1');
  // Remembered choices
  useEffect(() => {
    void (async () => {
      const id = await getSetting(PRESET_SETTING[kind]);
      setPresetId(presetById(id)?.kinds.includes(kind) ? id : presets[0].id);
      try { setOpts({ ...DEFAULT_OPTIONS, ...JSON.parse((await getSetting('label_options')) ?? '{}') }); } catch { /* keep the defaults */ }
    })();
  }, [kind]);   // eslint-disable-line react-hooks/exhaustive-deps
  const preset = presetById(presetId);
  const data = useLoad<LabelData>(async () => (kind === 'part'
    ? { kind: 'part', items: await partLabelData(ids) }
    : { kind: 'location', items: await locationLabelData(ids, andBelow) }), [kind, ids.join(','), andBelow]);
  const printer = useLoad(() => (preset ? printerFor(preset) : Promise.resolve(null)), [preset?.id]);
  const lo = { copies: num(copies) ?? 1, skip: (num(skip) ?? 1) - 1 };
  const preview = useMemo(() => (preset && data.data ? labelsPreview(preset, data.data, opts, { ...lo, skip: Math.max(0, lo.skip) }) : []),
    [preset, data.data, opts, copies, skip]);   // eslint-disable-line react-hooks/exhaustive-deps
  const count = data.data?.items.length ?? 0;
  const total = count * Math.max(1, Math.floor(lo.copies));
  const pages = preset && count ? pageCount(preset, count, { ...lo, skip: Math.max(0, lo.skip) }) : 0;

  const remember = async () => {
    if (preset) await setSetting(PRESET_SETTING[kind], preset.id);
    await setSetting('label_options', JSON.stringify(opts));
  };
  const pdf = () => {
    if (!preset || !data.data) throw new Error('Nothing to label');
    return labelsPdf(preset, data.data, opts, { ...lo, skip: Math.max(0, lo.skip) });
  };
  const fileName = () => {
    const items = data.data?.items ?? [];
    const one = items.length === 1 ? (kind === 'part' ? (items[0] as { pn: string }).pn : (items[0] as { name: string }).name) : null;
    return one ? `Label ${one}.pdf` : `Labels ${items.length} ${kind === 'part' ? 'parts' : 'locations'}.pdf`;
  };
  const set = (k: keyof LabelOptions, v: boolean) => setOpts((o) => ({ ...o, [k]: v }));

  return (
    <Modal title={title ?? (kind === 'part' ? 'Print part labels' : 'Print location labels')} onClose={onClose} xwide
      footer={<>
        <span className="muted small">{total} label{total === 1 ? '' : 's'}{preset?.sheet && pages ? ` on ${pages} sheet${pages === 1 ? '' : 's'}` : ''}</span>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button disabled={!total} onClick={() => void act(async () => { await remember(); const where = await savePdf('Save the labels', fileName(), pdf()); if (where) toast(`Saved ${where}`); })}>Save PDF…</button>
        <button disabled={!total} onClick={() => void act(async () => { await remember(); await openPdf(fileName(), pdf()); })}>Open PDF</button>
        {printer.data && (
          <button className="primary" disabled={!total} onClick={() => void act(async () => {
            await remember();
            toast(await printPdf(preset!, fileName(), pdf()));
            onClose();
          })}>Print</button>
        )}
      </>}>
      <div className="label-dialog">
        <div className="label-settings">
          <Field label="Labels" wide>
            <Select<string> value={presetId} onChange={setPresetId} options={presets.map((p) => ({ value: p.id, label: p.name }))} />
          </Field>
          <div className="label-checks">
            {kind === 'part' ? (
              <>
                <label className="check"><input type="checkbox" checked={opts.description} onChange={(e) => set('description', e.target.checked)} /> Description</label>
                <label className="check"><input type="checkbox" checked={opts.valuePackage} onChange={(e) => set('valuePackage', e.target.checked)} /> Value and package</label>
                <label className="check"><input type="checkbox" checked={opts.mpn} onChange={(e) => set('mpn', e.target.checked)} /> MPN</label>
                <label className="check"><input type="checkbox" checked={opts.location} onChange={(e) => set('location', e.target.checked)} /> Usual location</label>
              </>
            ) : (
              <>
                <label className="check"><input type="checkbox" checked={opts.path} onChange={(e) => set('path', e.target.checked)} /> Where it is (the locations above it)</label>
                <label className="check"><input type="checkbox" checked={andBelow} onChange={(e) => setAndBelow(e.target.checked)} /> Also every location inside {ids.length === 1 ? 'it' : 'them'}</label>
              </>
            )}
          </div>
          <div className="form-grid">
            <Field label="Copies of each"><input className="qty-input" value={copies} onChange={(e) => setCopies(e.target.value)} inputMode="numeric" /></Field>
            {preset?.sheet && (
              <Field label="Start at label" hint={`1 to ${labelsPerSheet(preset)}, across then down: to use up a part-used sheet`}>
                <input className="qty-input" value={skip} onChange={(e) => setSkip(e.target.value)} inputMode="numeric" />
              </Field>
            )}
          </div>
          <p className="small muted">
            {printer.data
              ? `Print sends ${preset?.printer === 'sheet' ? 'sheets' : 'labels'} straight to ${printer.data.replace(/_/g, ' ')}.`
              : `Open PDF to print from your PDF viewer${preset?.sheet ? ' at actual size (100%, not “fit to page”)' : ''}. To print in one click, choose a ${preset?.printer === 'sheet' ? 'sheet' : 'label'} printer in Settings → Labels.`}
          </p>
        </div>
        <div className={`label-preview ${preset?.sheet ? 'sheet' : 'tape'}`}>
          {preview.map((svg, i) => <div key={i} className="label-preview-item" dangerouslySetInnerHTML={{ __html: svg }} />)}
          {preset && !preset.sheet && total > preview.length && <div className="muted small">and {total - preview.length} more</div>}
          {data.data && !count && <p className="muted">Nothing to label.</p>}
        </div>
      </div>
    </Modal>
  );
}
