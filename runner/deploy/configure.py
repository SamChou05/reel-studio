"""Write raw Compose environment files outside the installed release."""
import getpass
import ipaddress
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
from urllib.parse import urlsplit


def origin(value, public=False):
    parsed = urlsplit(value)
    if (parsed.scheme != 'https' or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.path not in ('', '/') or parsed.query
            or parsed.fragment or not re.fullmatch(r'[A-Za-z0-9.-]+(?::[0-9]+)?', parsed.netloc)):
        raise ValueError('Use an HTTPS origin, e.g. https://studio.example.com.')
    host = parsed.hostname
    if public:
        labels = host.split('.')
        if (parsed.port is not None or len(labels) < 2 or any(
                not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', item)
                for item in labels)):
            raise ValueError('Use a public DNS name with standard HTTPS port 443.')
        try:
            ipaddress.ip_address(host)
        except ValueError:
            pass
        else:
            raise ValueError('Use a public DNS name for automatic HTTPS.')
    return 'https://' + parsed.netloc.lower()


def check_private(path, directory):
    mode = path.lstat()
    kind = stat.S_ISDIR if directory else stat.S_ISREG
    if not kind(mode.st_mode) or mode.st_uid != os.getuid() or mode.st_mode & 0o077:
        raise ValueError(f'{path} must belong to you and have mode {"0700" if directory else "0600"}.')


def load(path):
    check_private(path.parent, True)
    try:
        check_private(path, False)
    except FileNotFoundError:
        return {}
    fields = {}
    for line in path.read_text().splitlines():
        if not line or line.startswith('#'):
            continue
        name, equal, value = line.partition('=')
        if not equal or not re.fullmatch(r'[A-Z][A-Z0-9_]*', name):
            raise ValueError('Invalid runner.env entry. Use plain KEY=value lines.')
        fields[name] = value
    return fields


def save(path, fields):
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, 'w') as target:
            for k, v in fields.items():
                target.write(f'{k}={v}\n')
            target.flush()
            os.fsync(target.fileno())
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def ask(fields, key, label, secret=False, optional=False, check=None):
    current = fields.get(key, '')
    hint = ' [Enter to keep]' if current else (' [optional]' if optional else '')
    if current and optional:
        hint = ' [Enter to keep, - to clear]'
    while True:
        prompt = label + hint + ': '
        value = (getpass.getpass(prompt) if secret else input(prompt)).strip() or current
        if value == '-' and optional:
            value = ''
        if not value and not optional:
            print('A value is required.', file=sys.stderr)
            continue
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            print('Enter one line.', file=sys.stderr)
            continue
        try:
            if value and check:
                value = check(value)
        except ValueError as error:
            print(error, file=sys.stderr)
            continue
        if value:
            fields[key] = value
        else:
            fields.pop(key, None)
        return


def senders(value):
    contacts = [s.strip().lower() for s in value.split(',')]
    if any(not re.fullmatch(r'(?:\+[1-9]\d{4,14}|[^\s,@]+@[^\s,@]+\.[^\s,@]+)', s)
           for s in contacts):
        raise ValueError('Use comma-separated international phone numbers or iMessage emails.')
    return ','.join(contacts)


def numeric(value):
    if not re.fullmatch(r'\d+', value):
        raise ValueError('Enter a numeric ID.')
    return value


def configure(path, section):
    fields = load(path)
    if section == 'studio':
        ask(fields, 'REEL_STUDIO_URL', 'Private studio HTTPS origin', check=origin)
        ask(fields, 'REEL_RUNNER_TOKEN', 'Runner pairing token from Studio Settings', True)
        ask(fields, 'SITES_ACCESS_TOKEN', 'Private Site service access token', True, True)
    elif section in ('ingress', 'linq', 'instagram'):
        ask(fields, 'REEL_RUNNER_PUBLIC_URL', 'Public runner HTTPS origin',
            check=lambda v: origin(v, True))
        if section == 'linq':
            ask(fields, 'LINQ_API_KEY', 'Linq API key', True)
            ask(fields, 'LINQ_WEBHOOK_SECRET', 'Linq subscription signing secret', True)
            ask(fields, 'LINQ_ALLOWED_SENDERS', 'Allowed direct senders', check=senders)
            ask(fields, 'LINQ_LINE', 'Linq recipient number', optional=True)
        elif section == 'instagram':
            ask(fields, 'META_APP_ID', 'Meta app ID', check=numeric)
            ask(fields, 'META_APP_SECRET', 'Meta app secret', True)
            ask(fields, 'META_LOGIN_CONFIG_ID', 'Facebook Login for Business configuration ID',
                optional=True, check=numeric)
    else:
        raise ValueError('Choose studio, ingress, linq or instagram.')
    save(path, fields)
    print('Saved private runner settings.')


def main():
    os.umask(0o077)
    path = Path(os.environ['REEL_CONFIG_DIR']).absolute() / 'runner.env'
    section = sys.argv[1]
    if section in ('hostname', 'ready'):
        fields = load(path)
        if section == 'hostname':
            url = fields.get('REEL_RUNNER_PUBLIC_URL')
            if url:
                print(urlsplit(origin(url, True)).hostname)
        elif not fields.get('REEL_STUDIO_URL') or not fields.get('REEL_RUNNER_TOKEN'):
            raise ValueError('Run operator configure studio first.')
        return
    if not sys.stdin.isatty():
        raise ValueError('Open a terminal on your VM to enter credentials.')
    path.parent.mkdir(mode=0o700, exist_ok=True, parents=True)
    configure(path, section)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, EOFError, KeyboardInterrupt) as error:
        sys.exit(str(error) or 'Cancelled.')
