"""
Turns "Platform Data.xlsx" (cleaned list, 10 Dec 2026) into alumni_platform.csv for the `alumni` table.

    python3 make_alumni_csv_platform.py "~/Downloads/Platform Data.xlsx"

REAL personal data: never commit or share it. The sheet has only the last 4 digits of each mobile and no email.
alumni_all.csv (the earlier list) is left alone, to switch back.
"""
import collections, csv, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from make_alumni_csv import CAMPUS, SCHOOL, COLUMNS, clean, clean_name
from xlsx import rows as xlsx_rows

# Codes the earlier sheet did not have.
SCHOOLS = {**SCHOOL, 'GSCSE': 'School of Technology', 'GSCE': 'School of Technology', 'GIT': 'School of Technology',
           'GIM': 'School of Business', 'GIN': 'Institute of Nursing'}
CHILDREN = 'SWS'  # kindergarten and grade 1 pupils: not alumni, left out

def grad_year(span):
    """'20-24' is 2024, '95-99' is 1999, '99-NA' is blank."""
    end = span.rsplit('-', 1)[-1]
    if not re.fullmatch(r'\d\d', end):
        return ''
    return (2000 if int(end) <= 30 else 1900) + int(end)

def main(path):
    it = xlsx_rows(path)
    head = next(it)
    want = ['Regd No', 'Full Name', 'YoA-YoG', 'Campus', 'Institution', 'Department', 'Course', 'Stream', 'Phone Number']
    missing = [w for w in want if w not in head]
    if missing:
        sys.exit('Columns not found: ' + ', '.join(missing))
    at = {w: head.index(w) for w in want}
    out, seen, skipped = [], set(), collections.Counter()
    for r in it:
        get = lambda w: clean(r[at[w]]) if at[w] < len(r) else ''
        regd, name, school = get('Regd No'), get('Full Name'), get('Institution')
        if school == CHILDREN:
            skipped['school pupils (SWS)'] += 1
            continue
        if not regd or not name or regd in seen:
            skipped['no registration number or name, or repeated'] += 1
            continue
        seen.add(regd)
        campus = get('Campus').lower()
        campus = '' if campus == 'none' else campus
        if campus not in CAMPUS:
            skipped['unknown campus ' + campus] += 1
            continue
        course, stream = get('Course'), get('Stream')
        course, stream = ('' if course in ('-', 'None') else course), ('' if stream in ('-', 'None') else stream)
        if stream and stream.lower() != course.lower():
            course = ', '.join(x for x in (course, stream) if x)
        last4 = re.sub(r'\D', '', get('Phone Number'))
        out.append([regd, clean_name(name)[:200], CAMPUS[campus], grad_year(get('YoA-YoG')), SCHOOLS.get(school, school),
                    course[:200], get('Department'), last4 if len(last4) == 4 else '', ''])
    file = os.path.join(HERE, 'alumni_platform.csv')
    with open(file, 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh, lineterminator='\n')
        w.writerow(COLUMNS)
        w.writerows(out)
    print(len(out), 'rows', round(os.path.getsize(file) / 1e6, 1), 'MB', '| by campus', dict(collections.Counter(x[2] or 'none' for x in out)))
    print('skipped', dict(skipped))
    print('with last 4 digits', sum(bool(x[7]) for x in out), '| with batch year', sum(bool(x[3]) for x in out))
    print('schools', collections.Counter(x[4] or 'none' for x in out).most_common())

if __name__ == '__main__':
    main(sys.argv[1])
