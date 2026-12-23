"""A stand-in for Render that runs things in Docker; the real render_up.py and demo.py use it."""
import importlib.util, json, os, shlex, subprocess, sys, time, urllib.parse
from pathlib import Path
ROOT = Path('/home/user/project.management'); HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('render_up', ROOT / 'scripts/demo/render_up.py')
up = importlib.util.module_from_spec(spec); spec.loader.exec_module(up); demo = up.demo
STORE = HERE / 'render12.json'
NET = 'demo'
IMAGES = {'./apps/api/Dockerfile': 'pm-r-api', './apps/web/Dockerfile': 'pm-r-web',
          './infra/render/auth-edge/Dockerfile': 'pm-r-auth', './infra/render/keycloak/Dockerfile': 'pm-r-keycloak',
          './infra/render/admin/Dockerfile': 'pm-r-admin'}
PUBLIC = {'pm-demo-web': 'https://web.demo.test', 'pm-demo-auth': 'https://auth.demo.test', 'pm-demo-files': 'https://files.demo.test'}
state = json.loads(STORE.read_text()) if STORE.exists() else {'services': {}, 'db': None, 'jobs': {}, 'deploys': {}}
def keep(): STORE.write_text(json.dumps(state))
def docker(*a, check=True, **kw): return subprocess.run(['docker', *a], check=check, capture_output=True, text=True, **kw)

def env_args(s):
    env = dict(s['env'])
    if s['type'] == 'web_service': env.setdefault('PORT', '10000')
    if s['name'] in ('pm-demo-api', 'pm-demo-worker'):
        env['NODE_EXTRA_CA_CERTS'] = '/tls/ca.pem'   # the rehearsal's own authority
    out = ['-v', f'{HERE}/tls/ca.pem:/tls/ca.pem:ro']
    for k, v in env.items(): out += ['-e', f'{k}={v}']
    return out

def run_args(s, command):
    body = s['body']
    image = body['image']['imagePath'] if 'image' in body else IMAGES[body['serviceDetails']['envSpecificDetails']['dockerfilePath']]
    if not command: return [image]
    # As Render passes it on: no quote is read. "/bin/sh -c ..." keeps the rest as one script.
    argv = ['/bin/sh', '-c', command[len('/bin/sh -c '):]] if command.startswith('/bin/sh -c ') else command.split()
    return ['--entrypoint', argv[0], image, *argv[1:]]

def start(s):
    d = s['body']['serviceDetails']
    pre = d.get('preDeployCommand')
    if pre:
        ran = docker('run', '--rm', '--network', NET, *env_args(s), *run_args(s, pre), check=False)
        if ran.returncode: print(ran.stdout[-1500:], ran.stderr[-500:]); return 'pre_deploy_failed'
    docker('rm', '-f', s['name'], check=False)
    disk = ['-v', f"{s['name']}-disk:{d['disk']['mountPath']}"] if d.get('disk') else []
    user = ['--user', '0'] if d.get('disk') else []
    docker('run', '-d', '--name', s['name'], '--network', NET, *disk, *user, *env_args(s),
           *run_args(s, d['envSpecificDetails'].get('dockerCommand')))
    time.sleep(3)
    running = docker('inspect', s['name'], '--format', '{{.State.Running}}').stdout.strip()
    if running != 'true':
        print(docker('logs', '--tail', '15', s['name']).stdout[-2000:]); return 'update_failed'
    return 'live'

def public(s):
    return {'id': s['id'], 'name': s['name'], 'slug': s['name'], 'suspended': s['suspended'], 'environmentId': 'evm',
            'serviceDetails': {'url': PUBLIC.get(s['name'], s['name']),
                **{k: v for k, v in s['body']['serviceDetails'].items() if k in ('envSpecificDetails', 'preDeployCommand')}}}

def by_id(i): return next(s for s in state['services'].values() if s['id'] == i)

def answer(method, url, key, body=None):
    path = url.split('/v1/', 1)[1]; route, _, query = path.partition('?'); parts = route.split('/')
    name = urllib.parse.parse_qs(query).get('name', [''])[0]
    try:
        return handle(method, route, parts, name, body)
    finally:
        keep()

def handle(method, route, parts, name, body):
    ours = [s['id'] for s in state['services'].values()]
    if route == 'projects': return [{'project': {'id': 'prj', 'name': demo.RENDER_PROJECT, 'owner': {'id': 'own'}}}]
    if route == 'environments':
        return [{'environment': {'id': 'evm', 'name': 'demo', 'serviceIds': ours, 'databasesIds': ['dpg'] if state['db'] else []}}]
    if route == 'services' and method == 'GET':
        s = state['services'].get(name); return [{'service': public(s)}] if s else []
    if route == 'services':
        s = {'id': 'srv-' + body['name'], 'name': body['name'], 'type': body['type'], 'body': body, 'suspended': 'not_suspended',
             'env': {e['key']: e['value'] for e in body['envVars']}}
        state['services'][s['name']] = s; return {'service': public(s)}
    if route == 'postgres' and method == 'GET':
        return [{'postgres': state['db']}] if state['db'] else []
    if route == 'postgres':
        docker('run', '-d', '--name', 'pgdemo', '--network', NET, '-e', 'POSTGRES_PASSWORD=super', 'postgres:18.7-alpine')
        for _ in range(60):
            if docker('exec', 'pgdemo', 'psql', '-U', 'postgres', '-h', '127.0.0.1', '-c', 'select 1', check=False).returncode == 0: break
            time.sleep(1)
        for sql in ("create role pm_demo_owner login createdb createrole password 'owner'", 'create database pm_demo owner pm_demo_owner'):
            docker('exec', 'pgdemo', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql)
        state['db'] = {'id': 'dpg', 'name': body['name'], 'suspended': 'not_suspended', 'environmentId': body['environmentId']}; return state['db']
    if parts[0] == 'postgres':
        if parts[-1] == 'connection-info': return {'internalConnectionString': 'postgresql://pm_demo_owner:owner@pgdemo/pm_demo'}
        if parts[-1] in ('suspend', 'resume'):
            docker('stop' if parts[-1] == 'suspend' else 'start', 'pgdemo')
            state['db']['suspended'] = 'suspended' if parts[-1] == 'suspend' else 'not_suspended'; return {}
        return {**state['db'], 'status': 'available'}
    s = by_id(parts[1])
    if method == 'PATCH' and len(parts) == 2:
        for k, v in body['serviceDetails'].items():
            if k == 'envSpecificDetails': s['body']['serviceDetails'].setdefault(k, {}).update(v)
            else: s['body']['serviceDetails'][k] = v
        return public(s)
    if parts[2] == 'env-vars' and len(parts) == 3: s['env'] = {e['key']: e['value'] for e in body}; return {}
    if parts[2] == 'env-vars':
        if method == 'PUT': s['env'][parts[3]] = body['value']
        else: s['env'].pop(parts[3], None)
        return {}
    if parts[2] == 'deploys' and method == 'POST':
        did = f"dep-{len(state['deploys'])}"; state['deploys'][did] = start(s)
        state.setdefault('woken', {})[s['name']] = time.time()
        s.setdefault('deploys', []).append(did)
        # As Render may: "accepted", with no body, for one of them.
        return None if s['name'] == 'pm-demo-admin' else {'id': did}
    if parts[2] == 'deploys' and len(parts) == 3:
        return [{'deploy': {'id': d}} for d in s.get('deploys', [])[-1:]]
    if parts[2] == 'deploys': return {'id': parts[3], 'status': state['deploys'][parts[3]]}
    if parts[2] == 'jobs' and method == 'POST':
        jid = f"job-{len(state['jobs'])}"
        ran = docker('run', '--rm', '--network', NET, *env_args(s), *run_args(s, body['startCommand']), check=False)
        state['jobs'][jid] = 'succeeded' if ran.returncode == 0 else 'failed'
        lines = [l for l in (ran.stdout + ran.stderr).splitlines() if 'Nest]' not in l and '"level"' not in l]
        print(f"    [job log] {body['startCommand']}: " + ' | '.join(lines[-3:])[:300]); return {'id': jid}
    if parts[2] == 'jobs': return {'id': parts[3], 'status': state['jobs'][parts[3]]}
    if parts[2] in ('suspend', 'resume'):
        docker('stop' if parts[2] == 'suspend' else 'start', s['name'], check=False)
        s['suspended'] = 'suspended' if parts[2] == 'suspend' else 'not_suspended'; return {}
    raise demo.DemoError(f'the stand-in does not know {method} {route}')

# As Render's edge does: a part called live answers 502 at its public address for a while.
ASLEEP_SECONDS = 12
def asleep(url):
    name = next((n for n, address in PUBLIC.items() if url.startswith(address)), None)
    return name is not None and time.time() < state.get('woken', {}).get(name, 0) + ASLEEP_SECONDS

class Rehearsal(up.Up):
    def probe(self, url):
        if asleep(url):
            print(f'    [edge] 502 {url}'); return False
        return super().probe(url)

    def storage(self, url, kept):
        if asleep(url):
            raise demo.DemoError('The file store\'s set-up failed: 502 Bad Gateway')
        env = {**os.environ, 'DOCKER_NETWORK': NET, 'STORE_URL': 'http://pm-demo-files:10000',
               'MINIO_ROOT_PASSWORD': kept['MINIO_ROOT_PASSWORD'], 'S3_SECRET_ACCESS_KEY': kept['S3_API'],
               'S3_UPLOAD_SECRET_ACCESS_KEY': kept['S3_UPLOAD'], 'S3_DOCUMENT_SECRET_ACCESS_KEY': kept['S3_DOCUMENT']}
        if subprocess.run(['bash', str(ROOT / 'scripts/demo/storage-setup.sh')], env=env).returncode:
            raise demo.DemoError('storage set-up failed')
        print('file store set up')

os.environ.setdefault('DEMO_STATE_FILE', str(HERE / 'state12.json'))
os.environ['SSL_CERT_FILE'] = str(HERE / 'tls/ca.pem'); os.environ['DEMO_CA_FILE'] = str(HERE / 'tls/ca.pem')
for v in ('HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'ALL_PROXY', 'all_proxy'): os.environ.pop(v, None)
demo.request = answer
demo.PAUSE_SECONDS = 1
demo.CHECK_SECONDS = 240
command = sys.argv[1]
started = time.monotonic()
if command == 'up':
    if docker('network', 'inspect', NET, check=False).returncode:
        docker('network', 'create', NET)
    if docker('inspect', 'front', check=False).returncode:
        docker('run', '-d', '--name', 'front', '--network', NET, '--network-alias', 'web.demo.test', '--network-alias', 'auth.demo.test',
               '--network-alias', 'files.demo.test', '-p', '127.0.0.1:443:443', '-v', f'{HERE}/Caddyfile:/etc/caddy/front:ro',
               '-v', f'{HERE}/tls:/tls:ro', '--entrypoint', 'caddy', 'pm-r-web', 'run', '--config', '/etc/caddy/front', '--adapter', 'caddyfile')
    try:
        start_at = sys.argv[sys.argv.index('--from') + 1] if '--from' in sys.argv else up.STEPS[0]
        if '--only' in sys.argv:
            Rehearsal(up.BRANCH).only(sys.argv[sys.argv.index('--only') + 1].split(','))
        else:
            Rehearsal(up.BRANCH).run('--rebuild-data' in sys.argv, start_at)
        code = 0
    except demo.DemoError as error:
        print(f'render_up: {error}'); code = 1
else:
    code = demo.main([command])
print(f'== {command}: exit {code}, {time.monotonic() - started:.0f} s')
sys.exit(code)
