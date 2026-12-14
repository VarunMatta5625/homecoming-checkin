"""
Turns the alumni spreadsheet into one CSV for the `alumni` table (Table editor, Import data from CSV). The same file goes
into every campus project.

    python3 make_alumni_csv.py "~/Downloads/Alumni Data-2.xlsx"

Writes alumni_all.csv next to this script. REAL personal data: never commit or share it.
The campus column is VSKP, BLR, HYD, or blank when the spreadsheet has none (every phone downloads those). GIMSR is Visakhapatnam.
"""
import csv, os, re, sys, collections
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from xlsx import rows as xlsx_rows

CAMPUS = {'vsp': 'VSKP', 'gimsr': 'VSKP', 'hyd': 'HYD', 'blr': 'BLR', '': ''}
# The same names the guest list and the on-spot form use, so the school can be filled in. Others are spelled out; unknown codes stay.
SCHOOL = {'GST': 'School of Technology', 'GSS': 'School of Science', 'GSB': 'School of Business', 'GSP': 'School of Pharmacy',
          'GSL': 'School of Law', 'GSA': 'School of Architecture', 'GDCH': 'GITAM Dental College',
          'GSHSS': 'School of Humanities and Social Sciences', 'GSN': 'Institute of Nursing',
          'GIMSR': 'Institute of Medical Sciences and Research', 'GSPS': 'School of Paramedical Sciences',
          'KSPP': 'Kautilya School of Public Policy', 'CDL': 'Centre for Distance Learning', '-': '', 'None': '', 'EVENT': ''}
COLUMNS = ['regd', 'name', 'campus', 'batch_year', 'school', 'course', 'department', 'mobile', 'email']

clean = lambda v: ' '.join(v.split())

def clean_name(n):
    """Drops registration numbers glued into the name (any word with 5 digits in a row) and stray punctuation.
    A name with nothing readable left is kept as it was."""
    s = re.sub(r'\S*\d{5}\S*', '', n)
    s = re.sub(r'^[\W\d_]+', '', s)
    s = re.sub(r'[ ,_/(:;-]+$', '', s)
    s = ' '.join(s.split())
    return s if re.search(r'[^\W\d_]{2}', s) else n

def main(path):
    it = xlsx_rows(path)
    head = next(it)
    want = ['Regd No', 'Full Name', 'Year of Graduation', 'Course', 'Stream', 'Campus', 'Institution', 'Department', 'Phone Number', 'Personal Email']
    at = {}
    for w in want:
        hits = [i for i, h in enumerate(head) if h == w]
        at[w] = hits[0] if hits else None
    if at['Personal Email'] is None:
        at['Personal Email'] = 22
        print('Using column 23 for email:', head[22])
    missing = [w for w, i in at.items() if i is None]
    if missing:
        sys.exit('Columns not found: ' + ', '.join(missing))
    out = []
    seen, skipped = set(), collections.Counter()
    for r in it:
        get = lambda w: clean(r[at[w]]) if at[w] < len(r) else ''
        regd, name = get('Regd No'), get('Full Name')
        if not regd or not name or regd in seen:
            skipped['no registration number or name, or repeated'] += 1
            continue
        seen.add(regd)
        campus = get('Campus').lower()
        if campus not in CAMPUS:
            skipped['unknown campus ' + campus] += 1
            continue
        try:
            year = int(float(get('Year of Graduation')))
        except ValueError:
            year = 0
        course, stream = get('Course'), get('Stream')
        if stream and stream.lower() != course.lower():
            course = ', '.join(x for x in (course, stream) if x)
        school = get('Institution')
        department = re.sub(r',\s*(GST|GSS|GSB|GSP|GSHSS|GSL|GSA|GSN|GIMSR|GDCH)\b', '', get('Department'))
        email = get('Personal Email').lower()
        row = [regd, clean_name(name)[:200], CAMPUS[campus], year if 1900 <= year <= 2100 else '', SCHOOL.get(school, school), course[:200], department,
               re.sub(r'\D', '', get('Phone Number')), email if '@' in email else '']
        out.append(row)
    file = os.path.join(HERE, 'alumni_all.csv')
    with open(file, 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh, lineterminator='\n')
        w.writerow(COLUMNS)
        w.writerows(out)
    print(len(out), 'rows', round(os.path.getsize(file) / 1e6, 1), 'MB', '| by campus', dict(collections.Counter(x[2] or 'none' for x in out)))
    print('skipped', dict(skipped))

if __name__ == '__main__':
    main(sys.argv[1])
