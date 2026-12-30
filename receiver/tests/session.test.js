const assert = require('assert');
const net = require('net');
const {projectionInfo, start, phoneInfo} = require('../src/carlife-wireless-session');
const {mainMute, createTransition} = require('../src/carlife-mute-monitor');
const strings = (field, value) => Buffer.concat([Buffer.from([field * 8 + 2, Buffer.byteLength(value)]), Buffer.from(value)]);
const phone = (brand, model) => phoneInfo(Buffer.concat([strings(13, brand), strings(14, model)])).name;
assert.strictEqual(phone('samsung', 'SM-S9480'), 'samsung SM-S9480');
assert.strictEqual(phone('vivo', 'vivo X Fold6'), 'vivo X Fold6');
assert.strictEqual(phone('小米', '小米 15 Pro'), '小米 15 Pro');
assert.strictEqual(phone('HONOR', '非法\u202e文字'), '');
assert.strictEqual(phone('Samsung', ''), '');
const word = n => { const b=Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const png=Buffer.from('89504e470d0a1a0a','hex');
const field = b => Buffer.concat([word(b.length),b,Buffer.alloc(1)]);
const record = Buffer.concat([strings(1,'Music'),strings(2,'Song one'),strings(3,'Singer'),strings(4,'Album'),
    Buffer.concat([Buffer.from([42,png.length]),png]),Buffer.from([48,90,56,1]),strings(8,'idA'),Buffer.from([72,2])]);
assert.deepStrictEqual(projectionInfo(0x10035,record),Buffer.concat([
    ...['Music','Song one','Singer','Album',png,'idA'].map(x=>field(Buffer.from(x))),word(90),word(1),word(2)]));
assert.deepStrictEqual(projectionInfo(0x10036,Buffer.from([8,44])),word(44));
assert.deepStrictEqual(projectionInfo(0x10030,Buffer.concat([Buffer.from([8,1,16,4]),strings(3,'Road'),
    Buffer.from([32,90,40,12])])),Buffer.concat([word(1),word(4),word(90),word(12),field(Buffer.from('Road')),field(Buffer.alloc(0))]));
assert.strictEqual(projectionInfo(0x10035,Buffer.from([18,100,42])),null);
const transitions=[];
const transition=createTransition(muted=>transitions.push(muted));
const sink=(state,id=1)=>({listMainSinks:[{name:'MainSink',sinkID:id,muteState:state}]});
assert.strictEqual(mainMute(sink('MS_MUTED',2)),null);
transition(sink('MS_MUTED'));
transition(sink('MS_UNMUTED'));
transition(sink('MS_MUTED'));
transition(sink('MS_MUTED'));
transition(sink('MS_UNMUTED'));
assert.deepStrictEqual(transitions,[false,true,false]);
(async()=>{
    const ports=[7240,8240,9240,9241,9242,9340,9440];
    const peers=[], servers=[], commands=[], control=[];
    const open=ports.map((port,index)=>new Promise((resolve,reject)=>{
        const server=net.createServer(socket=>{
            peers[index]=socket;
            socket.on('data',chunk=>{if(index===5)commands.push(chunk);if(index===0)control.push(chunk);});
        });
        servers.push(server); server.once('error',reject); server.listen(port,'127.0.0.1',resolve);
    }));
    const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    let session;
    try {
        await Promise.all(open);
        const decoded=[];
        const audio=[];
        const identities=[];
        session=start('127.0.0.1','127.0.0.1',()=>{},async()=>{},null,info=>identities.push(info),null,null,null,(kind, data)=>audio.push([kind, data]),
            {onProjectionInfo:(kind, data)=>decoded.push([kind,data])});
        for(let i=0;i<50&&peers.filter(Boolean).length<7;i++) await delay(20);
        assert.strictEqual(peers.filter(Boolean).length,7);
        function send(index,code,body) {
            const short=index===0||index===5;
            const header=Buffer.alloc(short?8:12);
            if(short) header.writeUInt16BE(body.length,0); else header.writeUInt32BE(body.length,0);
            header.writeUInt32BE(code,short?4:8);
            peers[index].write(Buffer.concat([header,body]));
        }
        assert.strictEqual(session.setMusicMuted(true),false);
        send(0,0x10002,Buffer.from([8,1]));
        send(0,0x10004,Buffer.concat([strings(13,'samsung'),strings(14,'SM-S9480')]));
        await delay(60);
        const handshake = Buffer.concat(control);
        const packets = [];
        for (let offset=0; offset+8<=handshake.length;) {
            const length=handshake.readUInt16BE(offset);
            assert(offset+8+length<=handshake.length);
            packets.push({service:handshake.readUInt32BE(offset+4), body:handshake.subarray(offset+8,offset+8+length)});
            offset+=8+length;
        }
        const huInfo=packets.find(packet=>packet.service===0x18003);
        assert(huInfo,'device-information handshake must be sent');
        assert.deepStrictEqual(identities.map(device=>device.name),['samsung SM-S9480']);
        console.log('PASS: CarLife phone model reached the session callback over the TCP command channel');
        // Protobuf field 24, wire type 2, is tag 194: c2 01, not c2.
        // This exact wire fixture is parsed by the phone before its casting setup.
        assert.deepStrictEqual(huInfo.body,Buffer.from('0a054c696e75782203424d572a067838365f363452034d47556a064861726d616e7203503138c2010a56332e33342e305f4d4c','hex'));
        send(0,0x10008,Buffer.alloc(0));
        await delay(60);
        send(1,0x20001,Buffer.from([1]));
        send(2,0x30006,Buffer.from([1,2]));
        send(0,0x10035,record);
        send(0,0x10035,strings(2,'Song two'));
        send(0,0x10036,Buffer.from([8,44]));
        await delay(100);
        assert.strictEqual(session.setMusicMuted(true),true);
        assert.strictEqual(session.setMusicMuted(true),false);
        await delay(1900);
        send(2,0x30006,Buffer.from([1,2]));
        await delay(60);
        assert.strictEqual(session.setMusicMuted(false),true);
        assert.strictEqual(session.setMusicMuted(false),false);
        await delay(80);
        const sent=Buffer.concat(control);
        const service=Buffer.from('00018045','hex');
        const offset=sent.indexOf(service);
        assert(offset>=4);
        assert.deepStrictEqual(sent.subarray(offset+4,offset+14),Buffer.from([8,2,18,2,8,0,18,2,8,2]));
        const packet=Buffer.concat(commands);
        assert.strictEqual(packet.readUInt32BE(4),0x68008);
        assert.deepStrictEqual(packet.subarray(8,10),Buffer.from([8,0x20]));
        assert.strictEqual(packet.readUInt32BE(14),0x68008);
        assert.deepStrictEqual(packet.subarray(18),Buffer.from([8,0x1f]));
        assert.deepStrictEqual(decoded.map(x=>x[0]),[0x10035,0x10035,0x10036]);
        assert(decoded[1][1].includes(Buffer.from('Song two')));
        assert.strictEqual(session.audio.music.position,44);
        const format = Buffer.from([8, 0x80, 0xf7, 2, 16, 2, 24, 16]);
        // Run the real channel decoders too. The pressure test exercises the
        // subsequent volume-focus timeout with a controllable clock.
        audio.length = 0;
        const mono = Buffer.from([8, 0x80, 0x7d, 16, 1, 24, 16]);
        const prompt = Buffer.from([1, 2, 3, 4]);
        send(3, 0x40001, format);
        send(4, 0x50002, mono);
        send(3, 0x40003, prompt);
        send(4, 0x50003, prompt);
        send(4, 0x50006, Buffer.alloc(0));
        send(3, 0x40002, Buffer.alloc(0));
        for (let i=0; i<50 && audio.length<6; i++) await delay(10);
        const received = channel => audio.filter(([kind]) => (kind >>> 16) === channel);
        assert.deepStrictEqual(received(4), [
            [0x40001, Buffer.concat([word(48000),word(2),word(16)])], [0x40003,prompt], [0x40002,Buffer.alloc(0)]]);
        assert.deepStrictEqual(received(5), [
            [0x50002, Buffer.concat([word(16000),word(1),word(16)])], [0x50003,prompt], [0x50006,Buffer.alloc(0)]]);
        console.log('PASS: independent TCP navigation and voice PCM formats, End and Interrupt');
        const focus = active => Buffer.from([8, 1, 18, 4, 8, 3, 16, active]);
        send(0, 0x10026, focus(1));
        await delay(30);
        audio.length = 0;
        send(2, 0x30004, Buffer.alloc(0));
        send(2, 0x30001, format);
        send(2, 0x30002, Buffer.alloc(0));
        send(2, 0x30001, format);
        send(0, 0x10026, focus(0));
        send(0, 0x10026, focus(1));
        send(2, 0x30006, Buffer.from([1, 2]));
        await delay(130);
        assert.deepStrictEqual(audio.map(([kind])=>kind), [0x30004, 0x30001, 0x30001, 0x30006]);

        assert.deepStrictEqual([session.audio.music.rate, session.audio.music.channels, session.audio.music.bits],
            [48000, 2, 16]);
        const stereo = Buffer.alloc(3840);
        for (let i=0; i<stereo.length; i+=4) {
            stereo.writeInt16LE(i-1920, i);
            stereo.writeInt16LE(1920-i, i+2);
        }
        audio.length = 0;
        for (let i=0; i<20; i++) send(2, 0x30006, stereo);
        for (let i=0; i<50 && audio.length<20; i++) await delay(10);
        assert.strictEqual(audio.length,20);
        for (const [kind, body] of audio) {
            assert.strictEqual(kind,0x30006);
            assert.deepStrictEqual(body,stereo);
        }
        audio.length = 0;
        send(2, 0x30003, Buffer.alloc(0));
        await delay(30);
        assert.deepStrictEqual(audio.map(([kind])=>kind), [0x30003]);
        send(2, 0x30002, Buffer.alloc(0));
        send(0, 0x10026, focus(0));
        send(2, 0x30006, Buffer.from([1, 2]));
        // Repeated inactive updates must not keep postponing a real focus loss.
        for (let i=0; i<5; i++) {
            await delay(30);
            send(0, 0x10026, focus(0));
        }
        assert.deepStrictEqual(audio.slice(1).map(([kind])=>kind).sort((a,b)=>a-b), [0x10026, 0x30002]);
        assert.strictEqual(audio.find(([kind])=>kind===0x10026)[1].readUInt32BE(), 0);
        const navStatus = active => Buffer.from([8, 1, 18, 4, 8, 2, 16, active]);
        const turn = (action, distance) => Buffer.concat([
            Buffer.from([8, action, 16, 4]), strings(3, 'Road'),
            Buffer.from([32, 110, 40, distance])
        ]);
        decoded.length = 0;
        send(0, 0x10026, navStatus(1));
        send(0, 0x10030, turn(1, 100));
        send(0, 0x10026, navStatus(1));
        send(0, 0x10030, turn(2, 80));
        send(0, 0x10030, turn(3, 0));
        send(0, 0x10026, navStatus(0));
        await delay(125);
        assert.deepStrictEqual(decoded.map(([kind])=>kind), [0x10026,0x10030,0x10030,0x10030,0x10026]);
        assert.deepStrictEqual(decoded.map(([kind,body])=>kind===0x10026?body.readUInt32BE():body.readUInt32BE(12)), [1,100,80,0,0]);


    } finally {
        if(session) session.cancel();
        peers.forEach(socket=>socket.destroy());
        servers.forEach(server=>server.close());
    }
    console.log('PASS: real TCP session, two media records, progress, native navigation record validation, one mute pause, uninterrupted route during a PCM restart, true stop/release, HUD start, turn distance updates, and stop');
})().catch(error=>{console.error(error);process.exitCode=1;});
