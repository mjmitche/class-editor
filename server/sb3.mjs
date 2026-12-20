// Builds a .sb3 file, which is a zip of project.json plus its costumes and sounds.
import fs from 'node:fs';
import zlib from 'node:zlib';

export const zip = entries => {
    const local = [];
    const central = [];
    let offset = 0;
    for (const [name, data] of entries) {
        const nameBuf = Buffer.from(name);
        const body = zlib.deflateRawSync(data);
        // version, flags, method (deflate), time, date (1980-01-01), crc, sizes, name length, extra length
        const head = Buffer.alloc(26);
        head.writeUInt16LE(20, 0);
        head.writeUInt16LE(8, 4);
        head.writeUInt16LE(0x21, 8);
        head.writeUInt32LE(zlib.crc32(data), 10);
        head.writeUInt32LE(body.length, 14);
        head.writeUInt32LE(data.length, 18);
        head.writeUInt16LE(nameBuf.length, 22);
        local.push(Buffer.from('PK\x03\x04', 'latin1'), head, nameBuf, body);
        const tail = Buffer.alloc(14);
        tail.writeUInt32LE(offset, 10);
        central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, tail, nameBuf);
        offset += 30 + nameBuf.length + body.length;
    }
    const dir = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.write('PK\x05\x06', 'latin1');
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(dir.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, dir, end]);
};

export const buildSb3 = async (json, assets) => {
    const names = new Set();
    for (const target of JSON.parse(json).targets) {
        for (const item of [...(target.costumes ?? []), ...(target.sounds ?? [])]) {
            names.add(item.md5ext ?? `${item.assetId}.${item.dataFormat}`);
        }
    }
    const entries = [['project.json', Buffer.from(json)]];
    for (const name of names) {
        const file = await assets.find(name);
        if (!file) throw new Error(`Missing costume or sound ${name}`);
        entries.push([name, fs.readFileSync(file)]);
    }
    return zip(entries);
};
