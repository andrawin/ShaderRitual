"""
Fetch the Poly Haven assets Trassa is built from (all CC0, polyhaven.com/license).

    python tools/fetch-polyhaven.py <dir> [--soviet]

With --soviet, also what tools/build-soviet.py needs (Mikrorayon, Monument).

Writes <dir>/models/<id>/<id>.gltf, <dir>/tex/<id>_<map>_<res>.jpg and <dir>/hdr/<id>_4k.hdr.
"""
import concurrent.futures as cf
import json
import os
import sys
import urllib.request

OUT = sys.argv[1]
MODELS = ['concrete_road_barrier', 'concrete_road_barrier_02', 'Barrel_01', 'barrel_03', 'old_tyre', 'modular_electricity_poles', 'dead_tree_trunk_02',
          'tree_stump_01', 'namaqualand_boulder_02', 'rock_moss_set_01', 'wild_rooibos_bush', 'fir_sapling_medium']
TEX_1K = ['withered_grass', 'sparse_grass', 'gravel_ground_01', 'bark_brown_02', 'rusty_metal_02', 'rusty_metal_04', 'concrete_wall_008', 'worn_plaster_wall',
          'dirty_concrete', 'factory_brick', 'concrete_layers_02']
TEX_2K = ['asphalt_02', 'asphalt_04']
if '--soviet' in sys.argv:
    MODELS = []
    TEX_1K = TEX_1K + ['corrugated_iron_02', 'granite_wall', 'painted_metal_shutter', 'green_metal_rust', 'blue_metal_plate', 'concrete_floor_worn_001', 'painted_concrete']
    # The control room (tools/build-control.py).
    TEX_1K += ['metal_plate', 'painted_plaster_wall', 'floor_tiles_09', 'concrete_floor_painted']
    # Reaktor's operators (tools/build-operators.py).
    TEX_1K += ['cotton_jersey', 'denim_fabric_05', 'leather_white', 'ash_veneer']
    TEX_2K = []
SKIES = ['kloofendal_48d_partly_cloudy_puresky', 'table_mountain_2_puresky', 'kloppenheim_07_puresky']


def read(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'asset-fetch'})).read()


def save(url, path):
    if os.path.exists(path): return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = read(url)
    with open(path, 'wb') as f: f.write(data)


def files(i): return json.loads(read(f'https://api.polyhaven.com/files/{i}'))


def model(i):
    g = files(i)['gltf']['1k']['gltf']
    save(g['url'], f'{OUT}/models/{i}/{i}.gltf')
    for path, f in g['include'].items(): save(f['url'], f'{OUT}/models/{i}/{path}')


def texture(i, res):
    f = files(i)
    for k in ('Diffuse', 'nor_gl', 'arm'): save(f[k][res]['jpg']['url'], f'{OUT}/tex/{i}_{k}_{res}.jpg')


with cf.ThreadPoolExecutor(8) as ex:
    jobs = [ex.submit(model, i) for i in MODELS] + [ex.submit(texture, i, '1k') for i in TEX_1K] + [ex.submit(texture, i, '2k') for i in TEX_2K]
    if '--soviet' not in sys.argv: jobs += [ex.submit(save, files(i)['hdri']['4k']['hdr']['url'], f'{OUT}/hdr/{i}_4k.hdr') for i in SKIES]
    for j in jobs: j.result()
print('ok')
