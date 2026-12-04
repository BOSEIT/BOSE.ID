"""Baca nilai historis KPI dari Excel -> JSON. Pakai: python3 -I scripts/import-kpi.py file.xlsx keluaran.json"""
import json, sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
MONTHS = [7, 8, 9, 10]
# sheet: (kolom "Aktual" per bulan, [(groupId, nama, baris indikator, baris tambahan)])
LAYOUT = {
    'Admin Bose': ('EHKN', [('admin_bose', 'Yati', [4, 5, 6, 7], None), ('admin_bose', 'Kevin', [9, 10, 11, 12], None), ('admin_bose', 'Yosef', [14, 15, 16, 17], 18)]),
    'Admin Breville': ('EHKN', [('admin_breville', 'Leon', [3, 4, 5, 6], None)]),
    'SPV': ('DGJM', [('spv', 'Dul Fitri', [4, 5, 6, 8, 10, 11], None)]),
    'GUDANG': ('DGJM', [('gudang', 'Revina', [4, 5, 6, 7], None)]),
}
values = {}
for sheet, (cols, people) in LAYOUT.items():
    ws = wb[sheet]
    for group, person, rows, extra_row in people:
        for month, col in zip(MONTHS, cols):
            raw = [ws[f'{col}{r}'].value for r in rows]
            if not any(isinstance(v, (int, float)) for v in raw):
                continue
            a = [round(v * 100, 2) if isinstance(v, (int, float)) else 0 for v in raw]
            # kolom KPI (Rp) ada tepat di kanan kolom Aktual
            extra = ws[f'{chr(ord(col) + 1)}{extra_row}'].value if extra_row else 0
            values.setdefault(f'{group}__{person}', {})[str(month)] = {'a': a, 'extra': extra if isinstance(extra, (int, float)) else 0}
json.dump(values, open(sys.argv[2], 'w'), indent=1)
for k, v in values.items():
    print(k, {m: sum(e['a']) for m, e in v.items()}, 'tambahan', {m: e['extra'] for m, e in v.items() if e['extra']})
