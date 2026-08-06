import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../store/useStore';
import { User, FileText, CheckCircle2, UploadCloud } from 'lucide-react';
import { saveUserData } from '../../services/userService';
import { uploadPublicImage } from '../../services/storageService';
import { clearOnboardingSurvey, readOnboardingSurvey } from '../../domain/onboardingSurvey';

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : '알 수 없는 오류가 발생했습니다.';

const ProfileSetup = () => {
  const navigate = useNavigate();
  const { profile, setProfile, user, templateType, templateValue, socialLinks, customLinks } = useStore();
  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setProfile({ ...profile, [name]: value });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!user?.uid) {
      setErrorMessage('프로필 사진을 업로드하려면 로그인이 필요합니다.');
      e.target.value = '';
      return;
    }

    setErrorMessage('');
    setIsUploading(true);
    try {
      const downloadURL = await uploadPublicImage(`avatars/${user.uid}`, file);
      setProfile({ ...profile, avatarUrl: downloadURL });
    } catch (error) {
      console.error("Upload failed:", error);
      setErrorMessage(`프로필 사진 업로드에 실패했습니다. ${getErrorMessage(error)}`);
    } finally {
      setIsUploading(false);
    }
  };

  const handleFinish = async () => {
    setErrorMessage('');
    setIsSaving(true);
    try {
      // Save to Firebase if user is logged in
      if (user?.uid) {
        await saveUserData(user.uid, profile.username || user.uid, {
          profile,
          template: { type: templateType, value: templateValue },
          socialLinks,
          customLinks,
          onboardingSurvey: readOnboardingSurvey(user.uid),
        });
        clearOnboardingSurvey(user.uid);
      }
      navigate('/admin');
    } catch (error) {
      console.error("Error saving data:", error);
      setErrorMessage(`프로필 저장에 실패했습니다. ${getErrorMessage(error)}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleBack = () => {
    navigate('/onboarding/links');
  };

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-2xl mx-auto space-y-10 bg-white p-10 rounded-2xl shadow-sm border border-gray-100">
        
        <div className="text-center">
          <h1 className="text-3xl font-extrabold text-gray-900">Complete Your Profile</h1>
          <p className="mt-4 text-gray-600">Last step! Tell visitors a little bit about yourself.</p>
        </div>

        <div className="space-y-6">
          
          <div className="flex flex-col items-center mb-6">
            <label
              htmlFor="profile-avatar"
              className="relative w-24 h-24 rounded-full bg-gray-100 border-2 border-dashed border-gray-300 flex items-center justify-center overflow-hidden mb-4 group cursor-pointer transition-colors hover:bg-gray-50 focus-within:ring-2 focus-within:ring-indigo-500 focus-within:ring-offset-2"
            >
              {profile.avatarUrl ? (
                <img src={profile.avatarUrl} alt="현재 프로필 사진" className="w-full h-full object-cover group-hover:opacity-50 transition-opacity" />
              ) : (
                <User className="w-10 h-10 text-gray-400 group-hover:opacity-50 transition-opacity" aria-hidden="true" />
              )}
              <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/20">
                <UploadCloud className="w-8 h-8 text-white" aria-hidden="true" />
              </div>
              <input
                id="profile-avatar"
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                aria-label="프로필 사진 선택"
                disabled={isUploading}
              />
            </label>
            {isUploading && <p role="status" aria-live="polite" className="text-sm text-indigo-600 font-medium">업로드 중...</p>}
            {!isUploading && <p className="text-xs text-gray-500">프로필 사진 업로드 (클릭)</p>}
          </div>

          {errorMessage && (
            <div
              role="alert"
              aria-live="assertive"
              className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {errorMessage}
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="profile-username" className="block text-sm font-medium text-gray-700 flex items-center">
              <User className="w-4 h-4 mr-2 text-gray-400" /> Username (URL)
            </label>
            <div className="flex rounded-md shadow-sm mt-1">
              <span className="inline-flex items-center px-3 rounded-l-md border border-r-0 border-gray-300 bg-gray-50 text-gray-500 sm:text-sm font-medium">
                {window.location.host}/
              </span>
              <input
                id="profile-username"
                type="text"
                name="username"
                value={profile.username}
                onChange={handleChange}
                className="focus:ring-indigo-500 focus:border-indigo-500 flex-1 block w-full rounded-none rounded-r-md sm:text-sm border-gray-300 py-2 px-3 border"
                placeholder="graintoon"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="profile-name" className="block text-sm font-medium text-gray-700 flex items-center">
              <User className="w-4 h-4 mr-2 text-gray-400" /> Display Name
            </label>
            <input
              id="profile-name"
              type="text"
              name="name"
              value={profile.name}
              onChange={handleChange}
              className="focus:ring-indigo-500 focus:border-indigo-500 block w-full sm:text-sm border-gray-300 rounded-md py-2 px-3 border"
              placeholder="e.g. Jane Doe"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="profile-bio" className="block text-sm font-medium text-gray-700 flex items-center">
              <FileText className="w-4 h-4 mr-2 text-gray-400" /> Bio
            </label>
            <textarea
              id="profile-bio"
              name="bio"
              value={profile.bio}
              onChange={handleChange}
              rows={3}
              className="focus:ring-indigo-500 focus:border-indigo-500 block w-full sm:text-sm border-gray-300 rounded-md py-2 px-3 border resize-none"
              placeholder="A short bio about yourself"
            />
          </div>



        </div>

        <div className="flex justify-between pt-8 border-t border-gray-100">
          <button
            type="button"
            onClick={handleBack}
            className="px-6 py-3 border border-gray-300 text-base font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 transition-colors"
          >
            Back
          </button>
          <button
            type="button"
            onClick={handleFinish}
            disabled={isSaving}
            className="inline-flex items-center px-6 py-3 border border-transparent text-base font-medium rounded-md shadow-sm text-white bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 transition-colors disabled:opacity-50"
          >
            {isSaving ? 'Saving...' : <><CheckCircle2 className="w-5 h-5 mr-2" /> Finish & Build</>}
          </button>
        </div>

      </div>
    </div>
  );
};

export default ProfileSetup;
