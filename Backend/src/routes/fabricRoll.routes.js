const express = require('express');
const router = express.Router();
const {
    getNextFabricRollCode,
    getFabricRolls,
    getFabricRollById,
    createFabricRoll,
    updateFabricRoll,
    deleteFabricRoll
} = require('../controllers/fabricRoll.controller');
const { getRollLifecycleEndpoint } = require('../controllers/workOrder.controller');
const { authenticate, checkPermission, checkTenantModule } = require('../middlewares/rbac.middleware');

router.use(authenticate);
router.use(checkTenantModule('INVENTORY'));

router.get('/next-code', checkPermission('INVENTORY', 'READ'), getNextFabricRollCode);
router.get('/', checkPermission('INVENTORY', 'READ'), getFabricRolls);
router.get('/:id/lifecycle', checkPermission('INVENTORY', 'READ'), getRollLifecycleEndpoint);
router.get('/:id', checkPermission('INVENTORY', 'READ'), getFabricRollById);
router.post('/', checkPermission('INVENTORY', 'CREATE'), createFabricRoll);
router.put('/:id', checkPermission('INVENTORY', 'UPDATE'), updateFabricRoll);
router.delete('/:id', checkPermission('INVENTORY', 'DELETE'), deleteFabricRoll);

module.exports = router;
