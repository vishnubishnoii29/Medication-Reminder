const Medicine = require('../models/Medicine');

// Uses one unit of stock for a taken dose. Stock is only tracked when the user has set
// a total quantity; it never goes below zero. Emits `low_stock` to the owner's socket room
// when the remaining quantity reaches the alert threshold.
exports.consumeDose = async (medicineId, io) => {
  let medicine = await Medicine.findOneAndUpdate(
    { _id: medicineId, 'inventory.currentQuantity': { $gt: 0 } },
    { $inc: { 'inventory.currentQuantity': -1 } },
    { returnDocument: 'after' }
  );
  if (!medicine) medicine = await Medicine.findById(medicineId);
  if (!medicine) return { currentQuantity: 0, lowStock: false };

  const { currentQuantity, alertThreshold, totalQuantity } = medicine.inventory;
  const lowStock = totalQuantity > 0 && currentQuantity <= alertThreshold;

  if (lowStock && io) {
    io.to(String(medicine.user)).emit('low_stock', {
      medicineId: medicine._id, name: medicine.name, currentQuantity
    });
  }
  return { currentQuantity, lowStock };
};
