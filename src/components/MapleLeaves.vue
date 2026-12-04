<template>
  <transition name="maple-fade">
    <div v-if="active" class="maple-leaves" aria-hidden="true">
      <span
        v-for="leaf in leaves"
        :key="leaf.id"
        class="maple-leaf"
        :style="leaf.style"
        >🍁</span
      >
    </div>
  </transition>
</template>

<script>
// 纯装饰彩蛋：不拦截鼠标、不进入无障碍树，也不读写任何业务状态。
const LEAF_COUNT = 26;

export default {
  name: 'MapleLeaves',
  props: {
    active: {
      type: Boolean,
      default: false,
    },
  },
  data() {
    return { leaves: [] };
  },
  created() {
    this.leaves = Array.from({ length: LEAF_COUNT }, (_, index) => {
      const random = Math.random();
      return {
        id: index,
        style: {
          left: `${random * 100}%`,
          fontSize: `${14 + Math.random() * 18}px`,
          animationDuration: `${4.5 + Math.random() * 3.5}s`,
          // 负延迟让叶子一出现就分布在半空，而不是全部从屏幕顶端排队落下
          animationDelay: `${-Math.random() * 3}s`,
          '--drift': `${(Math.random() - 0.5) * 240}px`,
          '--spin': `${(Math.random() - 0.5) * 1080}deg`,
          '--leaf-opacity': `${0.45 + Math.random() * 0.5}`,
        },
      };
    });
  },
};
</script>

<style lang="scss" scoped>
.maple-leaves {
  position: fixed;
  inset: 0;
  z-index: 1005;
  overflow: hidden;
  pointer-events: none;
}

.maple-leaf {
  position: absolute;
  top: -12vh;
  line-height: 1;
  user-select: none;
  will-change: transform, opacity;
  animation-name: maple-fall;
  animation-timing-function: linear;
  animation-fill-mode: forwards;
}

@keyframes maple-fall {
  0% {
    transform: translate3d(0, -12vh, 0) rotate(0deg);
    opacity: 0;
  }
  12% {
    opacity: var(--leaf-opacity, 0.8);
  }
  88% {
    opacity: var(--leaf-opacity, 0.8);
  }
  100% {
    transform: translate3d(var(--drift, 0), 112vh, 0)
      rotate(var(--spin, 360deg));
    opacity: 0;
  }
}

.maple-fade-enter-active,
.maple-fade-leave-active {
  transition: opacity 0.35s ease;
}

.maple-fade-enter,
.maple-fade-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .maple-leaves {
    display: none;
  }
}
</style>
