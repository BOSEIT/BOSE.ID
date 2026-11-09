import Swal from 'sweetalert2';

export const PremiumAlert = Swal.mixin({
  customClass: {
    popup: 'bose-popup',
    title: 'bose-title',
    htmlContainer: 'bose-body',
    confirmButton: 'bose-btn-primary',
    icon: 'bose-icon',
  },
  buttonsStyling: false,
  showClass: {
    popup: 'bose-popup-enter',
  },
  hideClass: {
    popup: 'bose-popup-exit',
  },
});

export const PremiumConfirm = Swal.mixin({
  customClass: {
    popup: 'bose-popup',
    title: 'bose-title',
    htmlContainer: 'bose-body',
    confirmButton: 'bose-btn-primary',
    cancelButton: 'bose-btn-ghost',
    actions: 'bose-actions',
    icon: 'bose-icon',
  },
  buttonsStyling: false,
  showCancelButton: true,
  confirmButtonText: 'Konfirmasi',
  cancelButtonText: 'Batal',
  showClass: {
    popup: 'bose-popup-enter',
  },
  hideClass: {
    popup: 'bose-popup-exit',
  },
});

export const PremiumToast = Swal.mixin({
  toast: true,
  position: 'top-end',
  showConfirmButton: false,
  timer: 1800,
  timerProgressBar: false,
  customClass: {
    popup: 'bose-toast',
    title: 'bose-toast-title',
    icon: 'bose-toast-icon',
    htmlContainer: 'hidden',
  },
  buttonsStyling: false,
});
