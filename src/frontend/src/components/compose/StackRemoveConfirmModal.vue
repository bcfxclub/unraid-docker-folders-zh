<template>
  <ConfirmModal
    is-open
    title="移除堆栈"
    :message="message"
    confirm-label="移除堆栈"
    variant="danger"
    :checkbox-label="ownFiles ? '同时删除 Docker Folders 为该堆栈保存的 Compose 文件' : undefined"
    @confirm="emit('confirm', $event)"
    @cancel="emit('cancel')"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import ConfirmModal from '@/components/ConfirmModal.vue';
import { useComposeStore } from '@/stores/compose';
import { useDockerStore } from '@/stores/docker';

// Mounted only while a removal is pending (see useStackRemoveConfirm). The
// checkbox is the delete-files choice and starts unchecked; ConfirmModal
// hands its state to `confirm`.
const props = defineProps<{
  project: string;
}>();

const emit = defineEmits<{
  confirm: [deleteFiles: boolean];
  cancel: [];
}>();

const composeStore = useComposeStore();
const dockerStore = useDockerStore();

// The backend says whether the files are in the plugin's own stack folder.
// For any other stack there is no box, and no file is ever deleted.
const ownFiles = computed(() => composeStore.stacks.find((s) => s.project_name === props.project)?.own_files === true);
const hasContainers = computed(() => (dockerStore.containersByProject.get(props.project)?.length ?? 0) > 0);

const message = computed(() => {
  const kept = ownFiles.value ? '容器不受影响。除非勾选此框，否则 Compose 文件也不受影响。' : '容器和 Compose 文件均不受影响。';
  const base = `要从 Docker Folders 中移除“${props.project}”吗？其计划任务和所在文件夹也会一并移除。${kept}`;
  return hasContainers.value ? `${base}该堆栈仍有容器，请先执行“停止堆栈”。` : base;
});
</script>
