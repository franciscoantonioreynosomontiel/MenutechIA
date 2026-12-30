// Ajustes de la interfaz. La clave "anon" de Supabase es pública por diseño:
// la seguridad real la dan las políticas RLS y las claves guardadas en Vault.
window.MENUTECH_CONFIG = {
  accent: '#f97316',
  // Servidor de OpenHands Cloud.
  openhandsUrl: 'https://app.all-hands.dev',
  supabaseUrl: 'https://qqjhadwxboeichxtxree.supabase.co',
  supabaseAnonKey:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFxamhhZHd4Ym9laWNoeHR4cmVlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk4NDY4ODAsImV4cCI6MjA5NTQyMjg4MH0.dM1VaV-lDPxoPlOHGAIbgfCSE3RMdURcVubq8tTs6yQ',

  // Modelo 3D de la bienvenida. Si se dejan vacías las direcciones, se usa el
  // modelo activo guardado en Supabase y, si no hay, assets/models/asistente.glb.
  welcome: {
    modelUrl: '',
    modelHighUrl: '',
    modelMediumUrl: '',
    modelLowUrl: '',
    posterUrl: '',
    messages: [
      'Soy el asistente de Menutech y puedo ayudarte a desarrollar cualquier idea.',
      'Cuéntame qué necesitas y lo revisamos juntos.',
      'Cuando quieras, pulsa Comenzar.',
    ],
  },

  // Almacenamiento de archivos para los modelos. Solo hacen falta el nombre de
  // la cuenta y una preset de subida sin firma. La preset debe permitir archivos
  // sin formato y escribir en la carpeta indicada.
  cloudinary: {
    cloudName: 'dp776nphp',
    uploadPreset: 'vit0x7dr',
    folder: 'menutech/modelos',
  },
};
