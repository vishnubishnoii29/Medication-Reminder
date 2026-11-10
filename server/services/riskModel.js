// Evaluates the missed-dose random forest that ml/train_model.py exported as JSON.
// No Python service is needed at run time: training happens offline, serving happens here.
const fs = require('fs');
const path = require('path');
const logger = require('../config/logger');

const MODEL_PATH = path.join(__dirname, '..', 'ml', 'missed_dose_model.json');

let forest = null;
try {
  forest = JSON.parse(fs.readFileSync(MODEL_PATH, 'utf8'));
} catch (err) {
  logger.error(`Could not load the risk forest (${MODEL_PATH}): ${err.message}`);
}

const isLoaded = () => forest !== null;
const trainedOn = () => (forest && forest.meta && forest.meta.trained_on === 'real' ? 'real' : 'synthetic');

// Walk one tree to a leaf. scikit-learn compares float32 values, so round the input the same way
// or a value sitting exactly on a split could go the other way.
const walk = (tree, x32) => {
  let node = 0;
  while (tree.left[node] !== -1) {
    node = x32[tree.feature[node]] <= tree.threshold[node] ? tree.left[node] : tree.right[node];
  }
  return tree.p1[node];
};

// Probability (0..1) of a missed dose for [avgRate, hour 0-23, weekday 0-6 with Monday = 0].
const predictProbability = (features) => {
  if (!forest) throw new Error('Risk forest is not loaded');
  const x32 = features.map(Math.fround);
  let sum = 0;
  for (const tree of forest.trees) sum += walk(tree, x32);
  return sum / forest.trees.length;
};

module.exports = { isLoaded, trainedOn, predictProbability };
