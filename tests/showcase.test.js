import test from 'node:test';
import assert from 'node:assert';
import { createBlankProjectSceneData } from '../editor/project/serializer/templates.js';

test('createBlankProjectSceneData("showcase") builds complete multi-feature demo scene', () => {
  const sceneData = createBlankProjectSceneData('showcase');
  assert.ok(sceneData, 'sceneData should exist');
  assert.equal(sceneData.stage.bgMode, 'sky');
  assert.equal(sceneData.stage.shadowsEnabled, true);
  assert.equal(sceneData.environment.preset, 'sunset');

  const nodes = sceneData.nodes || [];
  assert.ok(nodes.length >= 8, 'Showcase scene should contain at least 8 node groups/objects');

  // Check for expected object names / kinds
  const nodeNames = nodes.map((n) => n.name);
  assert.ok(nodeNames.some((n) => n.includes('Pedestal')), 'Should include Pedestal');
  assert.ok(nodeNames.some((n) => n.includes('Personaje IK')), 'Should include IK Character');
  assert.ok(nodeNames.some((n) => n.includes('Lava')), 'Should include Lava shader object');
  assert.ok(nodeNames.some((n) => n.includes('Fuego')), 'Should include Fire particle emitter');
  assert.ok(nodeNames.some((n) => n.includes('Cristal')), 'Should include Holographic crystal');
  assert.ok(nodeNames.some((n) => n.includes('Mascota')), 'Should include Toon trophy');
  assert.ok(nodeNames.some((n) => n.includes('Emblema')), 'Should include Golden emblem');
  assert.ok(nodeNames.some((n) => n.includes('Cámara Showcase')), 'Should include Showcase Camera');

  // Check clips
  assert.ok(Array.isArray(sceneData.clips), 'sceneData should have clips array');
  assert.ok(sceneData.clips.length >= 1, 'Should include Showcase Loop animation clip');
  assert.equal(sceneData.clips[0].name, 'Showcase Loop');
});
